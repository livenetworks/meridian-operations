/**
 * Meridian Operations — Orders UI Coordinator (`data-meridian-orders`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Problem it solves: Coordinates cross-field directory search, hashed customer
 *    filter hydration, protected order deletion (with child line-item cascade when
 *    unpaid), detail query scoping, quick status transitions, shared new/edit form
 *    hydration with historical unit price preservation, autosave draft handling,
 *    custom validation, atomic multi-store line-item diffing/persistence, and toast
 *    feedback for `/orders`, `/orders/new`, `/orders/:id`, and `/orders/:id/edit`.
 * 2. Why declarative HTML is not enough: Order creation/editing requires multi-record
 *    line-item diffing against IndexedDB, Suspended-customer approval guards,
 *    Active-product enforcement with legacy row preservation, cross-field search over
 *    presenter-attached `customer_name`, and coordinated multi-store writes/deletes.
 * 3. Events listened to (on `this.dom`): `ashlar-search:change` (capture),
 *    `ashlar-table:set-data` (capture), `ashlar-list:request-data` (capture),
 *    `ashlar-table:request-data` (capture), `ashlar-options:set-data` (capture),
 *    `ashlar-validate:request-validate` (capture), `submit` (capture & bubble),
 *    `ashlar-autosave:before-restore`, `ashlar-autosave:restored`,
 *    `ashlar-autosave:saved`, `ashlar-repeater:added`, `ashlar-repeater:removed`,
 *    `input`, `change`, `click`, `ashlar-table:row-action`,
 *    `ashlar-data-store:created|updated|deleted|mutation-error`,
 *    `meridian-orders:delete-rejected`, `meridian-orders:directory-ready`,
 *    `meridian-orders:editor-ready`, `meridian-demo-reset:completed`,
 *    and `ashlar-router:before-navigate`.
 * 4. Commands and events dispatched (CQS): `ashlar-data-coordinator:request-create`,
 *    `ashlar-data-coordinator:request-update`, `ashlar-data-coordinator:request-delete`,
 *    `ashlar-data-coordinator:request-bulk-delete`, `ashlar-data-store:synced`,
 *    `ashlar-options:request-data`, `ashlar-repeater:request-add`,
 *    `ashlar-validate:set-custom`, `ashlar-validate:clear-custom`,
 *    `ashlar-toast:enqueue`, `meridian-orders:directory-ready`,
 *    `meridian-orders:editor-ready`, and `fill`/`ashlarFill`.
 * 5. Strict boundaries: Reads records strictly via `meridianRelations.records()`/
 *    `isLoaded()` or read-only store `getById`/`getAll` (no duplicate cache). Zero
 *    `document.*` calls, zero `createElement`/`innerHTML`/`insertAdjacentHTML`, zero
 *    direct store writes, and zero hardcoded display strings in JS.
 */
import { message } from '../models/messages.js';
import {
	isApprovalOrderStatus,
	hasDuplicateOrderNumber,
	suggestNextOrderNumber,
	canTransitionOrderForCustomer,
	validateOrderItemsDraft,
	diffOrderItems,
	computeLineTotal,
	computeOrderFinancials
} from '../models/ledger-model.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const {
		registerComponent,
		defineAttrs,
		attrSpec,
		dispatch,
		fill,
		ashlarFill,
		populateForm,
		serializeForm,
		hashGet,
		hashSet,
		hashFilterDecode,
		hashFilterEncode
	} = window.Ashlar;

	const SEARCH_FIELDS = ['id', 'order_number', 'customer_id', 'customer_name', 'status', 'payment_status', 'notes'];
	const AUTOSAVE_EXCLUDE = '[data-ashlar-autosave-exclude], input[type="password"]';
	const REPEATER_KEY_RE = /^order_items\[(\d+)\]\[/;
	const EDIT_ROUTE_RE = /^\/orders\/([^/]+)\/edit$/;
	const NEW_ROUTE_RE = /^\/orders\/new$/;

	const MAIN_ATTRIBUTES = {
		'data-meridian-orders': {
			type: 'marker',
			description: 'Coordinates Orders routes, validation guards, line-item persistence and toasts'
		}
	};
	const DIR_ATTRIBUTES = {
		'data-meridian-orders-directory': {
			type: 'marker',
			description: 'Pre-seeds hashed customer filter checkboxes before ashlar-filter initializes'
		}
	};
	const EDITOR_ATTRIBUTES = {
		'data-meridian-order-editor': {
			type: 'marker',
			description: 'Signals Order creation/edit form readiness for initialization'
		}
	};

	const MAIN_ATTR_SPEC = attrSpec(MAIN_ATTRIBUTES);
	const DIR_ATTR_SPEC = attrSpec(DIR_ATTRIBUTES);
	const EDITOR_ATTR_SPEC = attrSpec(EDITOR_ATTRIBUTES);

	// Capture any hashed customer filter before AshlarFilter boots and can clear unmatched checkboxes.
	let bootCustomerValues = (typeof window !== 'undefined' && window.location.pathname === '/orders')
		? (hashFilterDecode(hashGet('orders-customer'))?.values || null)
		: null;

	// If AshlarAutosave runs while include.js boot holds defer MeridianOrders mounting,
	// cancel the premature truncated restore and stash the draft for _initEditor().
	let pendingAutosave = null;
	window.addEventListener('ashlar-autosave:before-restore', (e) => {
		const form = e.target;
		if (!form?.matches?.('#order-form')) return;
		if (form.closest('#meridian-shell')?.meridianOrders) return;
		e.preventDefault();
		const path = window.Ashlar.router?.current?.()?.path || window.location.pathname || '';
		if (NEW_ROUTE_RE.test(path) && e.detail?.data && typeof e.detail.data === 'object' && !Array.isArray(e.detail.data)) {
			pendingAutosave = { path, data: e.detail.data };
		}
	}, true);

	function tokenizeQuery(term) {
		if (typeof window.Ashlar.tokenizeSearchQuery === 'function') {
			return window.Ashlar.tokenizeSearchQuery(term);
		}
		return String(term || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
	}

	function matchesTokens(record, tokens, fields) {
		if (!tokens.length) return true;
		if (typeof window.Ashlar.matchesSearchTokens === 'function') {
			return window.Ashlar.matchesSearchTokens(record, tokens, fields);
		}
		const haystack = fields
			.map((key) => String(record?.[key] ?? '').toLowerCase())
			.join(' ');
		return tokens.every((token) => haystack.includes(token));
	}

	function addDaysIso(isoDate, days) {
		const parts = String(isoDate || '').split('-').map(Number);
		if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return '';
		const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
		return dt.toISOString().slice(0, 10);
	}

	function clearSelectValues(container) {
		for (const sel of container.querySelectorAll('select[data-ashlar-value]')) {
			sel.removeAttribute('data-ashlar-value');
		}
	}

	function syncCustomersFilter(root, filter, customers, selected) {
		const tpl = root.querySelector('template[data-ashlar-template="order-customer-option"]');
		if (!tpl || !filter) return;
		const ids = new Set(customers.map((c) => c.id));
		const existing = new Map(
			Array.from(filter.querySelectorAll('[data-ashlar-filter-value]'), (el) => [el.getAttribute('data-ashlar-filter-value'), el])
		);
		for (const [id, el] of existing) {
			if (!ids.has(id)) el.closest('li')?.remove();
		}
		for (const cus of customers) {
			const existingInput = existing.get(cus.id);
			if (existingInput) {
				const labelSpan = existingInput.closest('li')?.querySelector('[data-ashlar-field="company_name"]');
				if (labelSpan && labelSpan.textContent !== cus.company_name) labelSpan.textContent = cus.company_name;
				existingInput.checked = selected.includes(cus.id);
				continue;
			}
			const node = tpl.content.cloneNode(true);
			fill(node, cus);
			const input = node.querySelector('input');
			if (input) input.checked = selected.includes(cus.id);
			filter.append(node);
		}
	}

	function MeridianOrders(dom) {
		this.dom = dom;
		defineAttrs(this, dom, MAIN_ATTR_SPEC);
		this._customersVer = 0;
		this._editorVer = 0;
		this._editingOrder = null;
		this._editingItems = [];
		this._editingPayments = [];
		this._filling = false;
		this._restoringAutosave = false;
		this._restoringSnapshot = null;
		this._saving = false;
		this._validationToast = null;
		this._pendingDeletes = new Set();
		this._ac = new AbortController();

		const { signal } = this._ac;
		const on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });
		const isOrderForm = (el) => Boolean(el?.matches?.('#order-form'));

		// ── Directory: cross-field search (Order Number + Customer Company Name) ──
		on('ashlar-search:change', (e) => {
			if (e.target?.id !== 'orders') return;
			e.preventDefault();
			e.stopImmediatePropagation();
			dispatch(e.target, 'ashlar-data-store:synced', {
				store: 'meridian_orders',
				added: 0,
				deleted: 0,
				changed: true,
				meta: { presenterRefresh: true }
			});
		}, true);

		on('ashlar-table:set-data', (e) => {
			if (e.target?.id !== 'orders-table' || !e.detail || !Array.isArray(e.detail.data)) return;
			const sourceEl = dom.querySelector('#orders');
			const term = (sourceEl?.getAttribute('data-ashlar-search') || '').trim();
			if (!term) return;
			const tokens = tokenizeQuery(term);
			if (!tokens.length) return;
			const filteredRows = e.detail.data.filter((row) => matchesTokens(row, tokens, SEARCH_FIELDS));
			e.detail.data = filteredRows;
			e.detail.filtered = filteredRows.length;
			e.detail.search = term;
		}, true);

		// ── Detail & related query scoping ──
		on('ashlar-list:request-data', (e) => this._scopeQuery(e), true);
		on('ashlar-table:request-data', (e) => this._scopeQuery(e), true);

		// ── Repeater product options filtering (Active + row's saved legacy product) ──
		on('ashlar-options:set-data', (e) => {
			if (!e.target?.matches?.('#order-items-repeater select[name$="[product_id]"]') || !e.detail) return;
			const row = e.target.closest('[data-ashlar-repeater-item]');
			const savedProductId = row?.getAttribute('data-meridian-saved-product-id') || '';
			e.detail.data = (e.detail.data || []).filter(
				(p) => p && (p.status === 'Active' || (savedProductId && p.id === savedProductId))
			);
			const savedVal = e.target.getAttribute('data-ashlar-value') || '';
			if (savedVal && !e.target.value) e.target.setAttribute('data-ashlar-value', savedVal);
		}, true);

		// ── Directory: protected row deletion ──
		on('ashlar-table:row-action', (e) => {
			if (e.target?.id !== 'orders-table' || e.detail?.action !== 'delete' || !e.detail.id) return;
			const id = e.detail.id;
			if (this._pendingDeletes.has(id)) return;
			const rel = this._relations();
			if (!rel || !rel.isLoaded('payments') || !rel.isLoaded('order_items')) {
				this._toast('error', 'error');
				return;
			}
			this._pendingDeletes.add(id);
			const hasPayments = rel.records('payments').some((p) => p.order_id === id);
			const ordersCoord = dom.querySelector('#orders');
			if (hasPayments) {
				dispatch(ordersCoord, 'ashlar-data-coordinator:request-delete', { id });
				return;
			}
			const itemIds = rel.records('order_items')
				.filter((i) => i.order_id === id)
				.map((i) => i.id);
			const itemsCoord = dom.querySelector('#order_items-coordinator');
			if (itemIds.length > 0 && itemsCoord) {
				dispatch(itemsCoord, 'ashlar-data-coordinator:request-bulk-delete', { ids: itemIds });
			}
			dispatch(ordersCoord, 'ashlar-data-coordinator:request-delete', { id });
		});

		// ── Detail: quick status transitions ──
		on('click', (e) => {
			const clearBtn = e.target.closest?.('#order-form [data-ashlar-autosave-clear]');
			if (clearBtn) {
				pendingAutosave = null;
				const form = clearBtn.closest('#order-form');
				if (form) {
					queueMicrotask(() => {
						if (!form.isConnected) return;
						const route = this._editorRoute();
						if (!route || route.isEdit) return;
						const editorEl = form.closest('#order-editor');
						this._filling = true;
						try {
							clearSelectValues(form);
							for (const row of form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]')) {
								row.removeAttribute('data-meridian-saved-product-id');
								row.setAttribute('data-meridian-last-product-id', '');
							}
							ashlarFill(form, null);
							this._seedNewDefaults(form);
						} finally {
							this._filling = false;
						}
						if (editorEl) this._recomputeSummary(editorEl);
					});
				}
				return;
			}

			const statusBtn = e.target.closest?.('[data-meridian-order-status]');
			if (statusBtn) this._handleQuickStatus(statusBtn);
		});

		// ── Form: autosave lifecycle ──
		on('ashlar-autosave:before-restore', (e) => {
			if (!isOrderForm(e.target)) return;
			const route = this._editorRoute();
			if (!route || route.isEdit || !e.detail?.data || typeof e.detail.data !== 'object' || Array.isArray(e.detail.data)) {
				this._restoringSnapshot = null;
				e.preventDefault();
				return;
			}
			delete e.detail.data.id;
			delete e.detail.data._method;

			let maxIdx = -1;
			for (const key of Object.keys(e.detail.data)) {
				const m = key.match(REPEATER_KEY_RE);
				if (m) maxIdx = Math.max(maxIdx, parseInt(m[1], 10));
			}
			const repeater = e.target.querySelector('#order-items-repeater');
			if (repeater?.ashlarRepeater && maxIdx >= 0) {
				const targetCount = maxIdx + 1;
				let prevCount = -1;
				while (repeater.ashlarRepeater.count < targetCount && repeater.ashlarRepeater.count < 200) {
					if (repeater.ashlarRepeater.count === prevCount) break;
					prevCount = repeater.ashlarRepeater.count;
					dispatch(repeater, 'ashlar-repeater:request-add', { focus: false });
				}
			}
			try { this._restoringSnapshot = JSON.stringify(e.detail.data); } catch (_) { this._restoringSnapshot = null; }
			this._restoringAutosave = true;
		});

		on('ashlar-autosave:restored', (e) => {
			if (!isOrderForm(e.target)) return;
			const form = e.target;
			const data = e.detail?.data || {};
			const customerSelect = form.elements.customer_id;
			if (customerSelect) {
				const cusVal = String(data.customer_id ?? customerSelect.value ?? '');
				if (cusVal) customerSelect.setAttribute('data-ashlar-value', cusVal);
				else customerSelect.removeAttribute('data-ashlar-value');
			}
			for (const row of form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]')) {
				const productSelect = row.querySelector('select[name$="[product_id]"]');
				if (!productSelect) continue;
				const restoredVal = String(data[productSelect.name] ?? productSelect.value ?? '');
				if (restoredVal) productSelect.setAttribute('data-ashlar-value', restoredVal);
				else productSelect.removeAttribute('data-ashlar-value');
				row.setAttribute('data-meridian-last-product-id', restoredVal);
			}
			if (this._restoringSnapshot && form.ashlarAutosave?.key) {
				try { localStorage.setItem(form.ashlarAutosave.key, this._restoringSnapshot); } catch (_) {}
			}
			this._restoringSnapshot = null;
			this._restoringAutosave = false;
			const editorEl = form.closest('#order-editor');
			if (editorEl) this._recomputeSummary(editorEl);
		});

		on('ashlar-autosave:saved', (e) => {
			if (!isOrderForm(e.target)) return;
			const route = this._editorRoute();
			if (!route || route.isEdit) {
				try { localStorage.removeItem(e.target.ashlarAutosave?.key); } catch (_) {}
			}
		});

		// ── Form: repeater add/remove & live totals ──
		on('ashlar-repeater:added', (e) => {
			if (e.target?.id !== 'order-items-repeater') return;
			const item = e.detail?.item;
			if (item && !this._filling && !this._restoringAutosave) {
				item.removeAttribute('data-meridian-saved-product-id');
				item.setAttribute('data-meridian-last-product-id', '');
			}
			const editorEl = e.target.closest('#order-editor');
			if (editorEl) this._recomputeSummary(editorEl);
		});

		on('ashlar-repeater:removed', (e) => {
			if (e.target?.id !== 'order-items-repeater') return;
			const editorEl = e.target.closest('#order-editor');
			if (editorEl) this._recomputeSummary(editorEl);
		});

		on('input', (e) => {
			const target = e.target;
			if (!target) return;
			if (target.id === 'order-number') {
				dispatch(target, 'ashlar-validate:clear-custom', { error: 'order_number_taken' });
				return;
			}
			const repeater = target.closest?.('#order-items-repeater');
			if (repeater) {
				const editorEl = repeater.closest('#order-editor');
				if (editorEl) this._recomputeSummary(editorEl);
			}
		});

		on('change', (e) => {
			const target = e.target;
			if (!target) return;
			if (target.id === 'order-created-at' || target.id === 'order-delivery-at') {
				const deliveryEl = dom.querySelector('#order-delivery-at');
				if (deliveryEl) dispatch(deliveryEl, 'ashlar-validate:clear-custom', { error: 'delivery_before_created' });
				return;
			}
			if (target.id === 'order-customer-id') {
				if (target.value) target.setAttribute('data-ashlar-value', target.value);
				else target.removeAttribute('data-ashlar-value');
				dispatch(target, 'ashlar-validate:clear-custom', { error: 'customer_suspended' });
				const statusEl = dom.querySelector('#order-status');
				if (statusEl) dispatch(statusEl, 'ashlar-validate:clear-custom', { error: 'customer_suspended' });
				return;
			}
			if (target.id === 'order-status') {
				dispatch(target, 'ashlar-validate:clear-custom', { error: 'customer_suspended' });
				const customerEl = dom.querySelector('#order-customer-id');
				if (customerEl) dispatch(customerEl, 'ashlar-validate:clear-custom', { error: 'customer_suspended' });
				const editorEl = target.closest('#order-editor');
				if (editorEl) this._recomputeSummary(editorEl);
				return;
			}
			if (target.matches?.('#order-items-repeater select[name$="[product_id]"]')) {
				if (target.value) target.setAttribute('data-ashlar-value', target.value);
				else target.removeAttribute('data-ashlar-value');
				dispatch(target, 'ashlar-validate:clear-custom', { error: 'product_inactive' });
				const row = target.closest('[data-ashlar-repeater-item]');
				if (!this._filling && !this._restoringAutosave && row) {
					const lastProductId = row.getAttribute('data-meridian-last-product-id') || '';
					const nextProductId = target.value || '';
					if (nextProductId !== lastProductId) {
						row.setAttribute('data-meridian-last-product-id', nextProductId);
						if (nextProductId) {
							const product = this._relations()?.records('products').find((p) => p.id === nextProductId);
							const priceInput = row.querySelector('input[name$="[unit_price]"]');
							if (product && priceInput) priceInput.value = String(product.sale_price);
						}
					}
				}
				const editorEl = target.closest('#order-editor');
				if (editorEl) this._recomputeSummary(editorEl);
				return;
			}
			const repeater = target.closest?.('#order-items-repeater');
			if (repeater) {
				const editorEl = repeater.closest('#order-editor');
				if (editorEl) this._recomputeSummary(editorEl);
			}
		});

		// ── Form: validation & atomic multi-store save ──
		on('ashlar-validate:request-validate', (e) => {
			if (!isOrderForm(e.target)) return;
			this._runValidation(e.target);
		}, true);

		on('submit', (e) => {
			if (!isOrderForm(e.target)) return;
			const rel = this._relations();
			if (!rel || !rel.isLoaded('orders') || !rel.isLoaded('customers') || !rel.isLoaded('products')) {
				this._validationToast = ['error', 'error'];
				e.preventDefault();
			}
		}, true);

		on('submit', (e) => {
			if (!isOrderForm(e.target)) return;
			const form = e.target;
			if (e.defaultPrevented) {
				this._preserveNewDraft(form);
				if (this._validationToast) {
					const [kind, type] = this._validationToast;
					this._validationToast = null;
					this._toast(kind, type);
				}
				return;
			}
			e.preventDefault();
			this._handleSubmit(form);
		});

		// ── Store events & route lifecycle ──
		on('ashlar-data-store:created', ({ detail: d }) => {
			if (d?.store === 'meridian_customers') this._refreshCustomers();
		});
		on('ashlar-data-store:updated', ({ detail: d }) => {
			if (d?.store === 'meridian_customers') this._refreshCustomers();
		});
		on('ashlar-data-store:deleted', ({ detail: d }) => {
			if (d?.store === 'meridian_customers') {
				this._refreshCustomers();
				return;
			}
			if (d?.store === 'meridian_orders' && this._pendingDeletes.delete(d.id)) {
				this._toast('deleted', 'success');
			}
		});
		on('ashlar-data-store:mutation-error', ({ detail: d }) => {
			if (d?.store === 'meridian_orders' && d.action === 'delete' && this._pendingDeletes.size) {
				this._pendingDeletes.clear();
				this._toast('error', 'error');
			}
		});
		on('meridian-orders:delete-rejected', ({ detail }) => {
			if (!detail?.ids?.some((id) => this._pendingDeletes.delete(id))) return;
			this._toast(detail.reason === 'linked' ? 'blocked' : 'error', detail.reason === 'linked' ? 'warn' : 'error');
		});
		on('meridian-orders:directory-ready', () => this._refreshCustomers());
		on('meridian-orders:editor-ready', (e) => this._initEditor(e.target));
		on('meridian-demo-reset:completed', () => this._refreshCustomers());

		on('ashlar-router:before-navigate', (e) => {
			if (!dom.querySelector('#orders-directory') || e.detail?.to === '/orders') return;
			const source = dom.querySelector('#orders');
			if (!source) return;
			source.setAttribute('data-ashlar-search', '');
			for (const k of ['filters', 'sort-field', 'sort-direction']) {
				source.removeAttribute('data-ashlar-data-coordinator-' + k);
			}
		});

		// Re-issue scoped requests if detail/related views mounted before this module finished loading.
		for (const el of dom.querySelectorAll('#order-detail, [data-meridian-order-related]')) {
			const kind = el.hasAttribute('data-ashlar-list') ? 'list' : 'table';
			dispatch(el, 'ashlar-' + kind + ':request-data', {
				[kind]: el.getAttribute('data-ashlar-' + kind),
				filters: {},
				sort: null,
				search: ''
			});
		}

		// Handle cold-load cases where directory/editor mounted before this module evaluated.
		if (dom.querySelector('#order-customer-filter')) this._refreshCustomers();
		if (dom.querySelector('#orders-table') && (dom.querySelector('#orders')?.getAttribute('data-ashlar-search') || '').trim()) {
			dispatch(dom.querySelector('#orders'), 'ashlar-data-store:synced', {
				store: 'meridian_orders',
				added: 0,
				deleted: 0,
				changed: true,
				meta: { presenterRefresh: true }
			});
		}
		const mountedEditor = dom.querySelector('#order-editor');
		if (mountedEditor) this._initEditor(mountedEditor);
	}

	MeridianOrders.prototype._layer = function () {
		return this.dom.querySelector('#meridian-data-layer');
	};

	MeridianOrders.prototype._ledgerDomain = function () {
		return this.dom.querySelector('#meridian-ledger-domain');
	};

	MeridianOrders.prototype._relations = function () {
		return this._layer()?.meridianRelations || null;
	};

	MeridianOrders.prototype._store = async function (storeId) {
		await this._layer()?.meridianLocalPersistence?.ready;
		return this.dom.querySelector('#' + storeId)?.ashlarDataStore || null;
	};

	MeridianOrders.prototype._toast = function (kind, type) {
		const root = this.dom.querySelector('#order-dict');
		if (!root) return;
		dispatch(this.dom.ownerDocument.defaultView, 'ashlar-toast:enqueue', {
			type,
			title: message(root, 'order-' + kind + '-title'),
			message: message(root, 'order-' + kind + '-message')
		});
	};

	MeridianOrders.prototype._editorRoute = function () {
		const win = this.dom.ownerDocument.defaultView;
		const path = window.Ashlar.router?.current?.()?.path || win.location.pathname || '';
		const editMatch = path.match(EDIT_ROUTE_RE);
		if (editMatch) {
			return { isEdit: true, orderId: decodeURIComponent(editMatch[1]) };
		}
		if (NEW_ROUTE_RE.test(path)) {
			return { isEdit: false, orderId: '' };
		}
		return null;
	};

	MeridianOrders.prototype._preserveNewDraft = function (form) {
		const route = this._editorRoute();
		if (!route || route.isEdit || !form.ashlarAutosave?.key) return;
		try {
			const data = serializeForm(form, { exclude: AUTOSAVE_EXCLUDE });
			localStorage.setItem(form.ashlarAutosave.key, JSON.stringify(data));
		} catch (_) {}
	};

	MeridianOrders.prototype._scopeQuery = function (e) {
		const id = window.Ashlar.router.current()?.params?.id || '';
		if (e.target.id === 'order-detail') {
			e.detail.filters = { id: [id] };
			return;
		}
		const field = e.target.getAttribute('data-meridian-order-related');
		if (!field) return;
		if (field === 'order_id') {
			e.detail.filters = { order_id: [id] };
			if (e.target.id === 'order-payments' && !e.detail.sort) {
				e.detail.sort = { field: 'payment_date', direction: 'desc' };
			}
			return;
		}
		if (field === 'entity_url') {
			e.detail.filters = { entity_url: ['/orders/' + id] };
			e.detail.sort = { field: 'created_at', direction: 'desc' };
		}
	};

	MeridianOrders.prototype._refreshCustomers = async function () {
		const filter = this.dom.querySelector('#order-customer-filter');
		if (!filter) return;
		const ver = ++this._customersVer;
		const layer = this._layer();
		await layer?.meridianLocalPersistence?.ready;
		await layer?.meridianRelations?.settled;
		if (ver !== this._customersVer || !filter.isConnected) return;

		const customers = (this._relations()?.records('customers') || [])
			.slice()
			.sort((a, b) => String(a.company_name || '').localeCompare(String(b.company_name || '')));
		const customerIds = new Set(customers.map((c) => c.id));

		let selected = hashFilterDecode(hashGet('orders-customer'))?.values || [];
		if (!selected.length && bootCustomerValues?.length) selected = bootCustomerValues;
		bootCustomerValues = null;

		syncCustomersFilter(this.dom, filter, customers, selected);
		const valid = selected.filter((id) => customerIds.has(id));
		if (valid.length) {
			filter.setAttribute('data-ashlar-filter-values', valid.map(encodeURIComponent).join(','));
			if (!hashGet('orders-customer')) hashSet('orders-customer', hashFilterEncode('customer_id', valid));
		} else if (selected.length) {
			filter.removeAttribute('data-ashlar-filter-values');
			hashSet('orders-customer', null);
		}
	};

	MeridianOrders.prototype._handleQuickStatus = async function (btn) {
		const nextStatus = btn.getAttribute('data-meridian-order-status');
		const id = window.Ashlar.router.current()?.params?.id || '';
		if (!nextStatus || !id || btn.disabled) return;
		const rel = this._relations();
		if (!rel || !rel.isLoaded('orders') || !rel.isLoaded('customers') || !rel.isLoaded('order_items')) {
			this._toast('error', 'error');
			return;
		}
		const order = rel.records('orders').find((o) => o.id === id);
		if (!order) {
			this._toast('missing', 'error');
			return;
		}
		const customer = rel.records('customers').find((c) => c.id === order.customer_id);
		if (!canTransitionOrderForCustomer(customer, nextStatus, order)) {
			this._toast('suspended', 'warn');
			return;
		}
		const orderItems = rel.records('order_items').filter((i) => i.order_id === id);
		if (isApprovalOrderStatus(nextStatus) && !(orderItems.length > 0 && orderItems.every((i) => Number(i.quantity) > 0))) {
			this._toast('empty-items', 'warn');
			return;
		}
		btn.disabled = true;
		try {
			const ordersCoord = this.dom.querySelector('#orders');
			dispatch(ordersCoord, 'ashlar-data-coordinator:request-update', {
				id: order.id,
				data: { status: nextStatus }
			});
			await this._layer()?.meridianLocalPersistence?.settled;
			await this._ledgerDomain()?.meridianLedgerRollups?.settled;
			this._toast(nextStatus === 'Approved' ? 'approved' : 'status-updated', 'success');
		} catch (_) {
			this._toast('error', 'error');
		} finally {
			if (btn.isConnected) btn.disabled = false;
		}
	};

	MeridianOrders.prototype._applyAutosaveDraft = function (form, rawData) {
		const data = { ...rawData };
		delete data.id;
		delete data._method;
		let snapshot = null;
		try { snapshot = JSON.stringify(data); } catch (_) {}

		let maxIdx = -1;
		for (const key of Object.keys(data)) {
			const m = key.match(REPEATER_KEY_RE);
			if (m) maxIdx = Math.max(maxIdx, parseInt(m[1], 10));
		}

		this._restoringAutosave = true;
		this._filling = true;
		try {
			const repeater = form.querySelector('#order-items-repeater');
			if (repeater?.ashlarRepeater && maxIdx >= 0) {
				const targetCount = maxIdx + 1;
				let prevCount = -1;
				while (repeater.ashlarRepeater.count < targetCount && repeater.ashlarRepeater.count < 200) {
					if (repeater.ashlarRepeater.count === prevCount) break;
					prevCount = repeater.ashlarRepeater.count;
					dispatch(repeater, 'ashlar-repeater:request-add', { focus: false });
				}
			}
			if (typeof populateForm === 'function') populateForm(form, data);
			const customerSelect = form.elements.customer_id;
			if (customerSelect) {
				const cusVal = String(data.customer_id ?? customerSelect.value ?? '');
				if (cusVal) customerSelect.setAttribute('data-ashlar-value', cusVal);
				else customerSelect.removeAttribute('data-ashlar-value');
			}
			for (const row of form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]')) {
				const productSelect = row.querySelector('select[name$="[product_id]"]');
				if (!productSelect) continue;
				const restoredVal = String(data[productSelect.name] ?? productSelect.value ?? '');
				if (restoredVal) productSelect.setAttribute('data-ashlar-value', restoredVal);
				else productSelect.removeAttribute('data-ashlar-value');
				row.setAttribute('data-meridian-last-product-id', restoredVal);
			}
			if (snapshot && form.ashlarAutosave?.key) {
				try { localStorage.setItem(form.ashlarAutosave.key, snapshot); } catch (_) {}
			}
		} finally {
			this._restoringAutosave = false;
			this._filling = false;
		}
	};

	MeridianOrders.prototype._seedNewDefaults = function (form) {
		const todayIso = new Date().toISOString().slice(0, 10);
		const year = Number(todayIso.slice(0, 4)) || 2026;
		const orders = this._relations()?.records('orders') || [];
		if (form.elements.order_number && !form.elements.order_number.value) {
			form.elements.order_number.value = suggestNextOrderNumber(orders, year);
		}
		if (form.elements.created_at && !form.elements.created_at.value) {
			form.elements.created_at.value = todayIso;
		}
		if (form.elements.expected_delivery_at && !form.elements.expected_delivery_at.value) {
			form.elements.expected_delivery_at.value = addDaysIso(form.elements.created_at?.value || todayIso, 14);
		}
	};

	MeridianOrders.prototype._ensureRepeaterOptions = function (editorEl) {
		const customerSelect = editorEl.querySelector('#order-customer-id');
		if (customerSelect) {
			dispatch(customerSelect, 'ashlar-options:request-data', { options: 'customers' });
		}
		for (const sel of editorEl.querySelectorAll('#order-items-repeater select[name$="[product_id]"]')) {
			dispatch(sel, 'ashlar-options:request-data', { options: 'products' });
		}
	};

	MeridianOrders.prototype._readDraftRows = function (form) {
		const rows = [];
		for (const row of form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]')) {
			const idInput = row.querySelector('[data-meridian-item-id]');
			const productSelect = row.querySelector('select[name$="[product_id]"]');
			const qtyInput = row.querySelector('input[name$="[quantity]"]');
			const priceInput = row.querySelector('input[name$="[unit_price]"]');
			const discInput = row.querySelector('input[name$="[discount_pct]"]');
			rows.push({
				row,
				id: idInput?.value || '',
				product_id: productSelect?.value || productSelect?.getAttribute('data-ashlar-value') || '',
				quantity: qtyInput?.value ?? '',
				unit_price: priceInput?.value ?? '',
				discount_pct: discInput?.value ?? '',
				productSelect
			});
		}
		return rows;
	};

	MeridianOrders.prototype._recomputeSummary = function (editorEl) {
		const form = editorEl.querySelector('#order-form');
		const summaryEl = editorEl.querySelector('#order-form-summary');
		if (!form || !summaryEl) return;

		const rows = this._readDraftRows(form);
		const draftItems = rows.map((r) => {
			const line_total = computeLineTotal(r.quantity, r.unit_price, r.discount_pct);
			const totalEl = r.row.querySelector('[data-meridian-line-total]');
			if (totalEl) {
				const fixed = line_total.toFixed(2);
				totalEl.setAttribute('value', fixed);
				totalEl.setAttribute('data-ashlar-value', fixed);
				if (!totalEl.ashlarNumber) totalEl.textContent = fixed;
			}
			return { line_total };
		});

		const status = form.elements.status?.value || 'Draft';
		const fin = computeOrderFinancials({ status }, draftItems, this._editingPayments || []);
		fill(summaryEl, fin);
	};

	MeridianOrders.prototype._initEditor = async function (editorEl) {
		if (!editorEl) return;
		const ver = ++this._editorVer;
		this._restoringAutosave = false;

		const layer = this._layer();
		await layer?.meridianLocalPersistence?.ready;
		await layer?.meridianRelations?.settled;
		await this._ledgerDomain()?.meridianLedgerRollups?.settled;
		if (ver !== this._editorVer || !editorEl.isConnected) return;

		const route = this._editorRoute();
		const form = editorEl.querySelector('#order-form');
		if (!route || !form) return;

		if (!route.isEdit) {
			this._editingOrder = null;
			this._editingItems = [];
			this._editingPayments = [];
			fill(editorEl, {
				is_new: true,
				is_edit: false,
				is_ready: true,
				is_missing: false,
				order_number: '',
				back_href: '/orders'
			});
			this._seedNewDefaults(form);
			if (pendingAutosave && NEW_ROUTE_RE.test(pendingAutosave.path)) {
				const draft = pendingAutosave.data;
				pendingAutosave = null;
				this._applyAutosaveDraft(form, draft);
			}
			this._ensureRepeaterOptions(editorEl);
			this._recomputeSummary(editorEl);
			return;
		}

		pendingAutosave = null;

		try {
			const ordersStore = await this._store('meridian_orders');
			const order = ordersStore ? await ordersStore.getById(route.orderId) : null;
			if (ver !== this._editorVer || !editorEl.isConnected) return;

			if (!order) {
				this._editingOrder = null;
				this._editingItems = [];
				this._editingPayments = [];
				fill(editorEl, {
					is_new: false,
					is_edit: true,
					is_ready: false,
					is_missing: true,
					order_number: route.orderId,
					back_href: '/orders'
				});
				this._toast('missing', 'error');
				return;
			}

			const [itemsStore, paymentsStore] = await Promise.all([
				this._store('meridian_order_items'),
				this._store('meridian_payments')
			]);
			const [itemsRes, paymentsRes] = await Promise.all([
				itemsStore ? itemsStore.getAll({ filters: { order_id: [order.id] } }) : Promise.resolve({ data: [] }),
				paymentsStore ? paymentsStore.getAll({ filters: { order_id: [order.id] } }) : Promise.resolve({ data: [] })
			]);
			if (ver !== this._editorVer || !editorEl.isConnected) return;

			const items = (itemsRes.data || [])
				.slice()
				.sort((a, b) => String(a.id).localeCompare(String(b.id)));
			const payments = paymentsRes.data || [];

			this._editingOrder = order;
			this._editingItems = items;
			this._editingPayments = payments;

			fill(editorEl, {
				is_new: false,
				is_edit: true,
				is_ready: true,
				is_missing: false,
				order_number: order.order_number,
				back_href: '/orders/' + order.id
			});

			this._filling = true;
			try {
				const customerSelect = form.elements.customer_id;
				if (customerSelect && order.customer_id) {
					customerSelect.setAttribute('data-ashlar-value', String(order.customer_id));
				}

				ashlarFill(form, { ...order, order_items: items });

				// Stamp legacy product markers and exact historical unit_price synchronously
				// before async AshlarOptions hydration runs on newly cloned repeater rows.
				const rowEls = form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]');
				for (let i = 0; i < rowEls.length && i < items.length; i++) {
					const row = rowEls[i];
					const item = items[i];
					const idInput = row.querySelector('[data-meridian-item-id]');
					if (idInput) idInput.value = String(item.id);
					if (item.product_id) {
						row.setAttribute('data-meridian-saved-product-id', String(item.product_id));
						row.setAttribute('data-meridian-last-product-id', String(item.product_id));
						const productSelect = row.querySelector('select[name$="[product_id]"]');
						if (productSelect) productSelect.setAttribute('data-ashlar-value', String(item.product_id));
					}
					const qtyInput = row.querySelector('input[name$="[quantity]"]');
					if (qtyInput && item.quantity != null) qtyInput.value = String(item.quantity);
					const priceInput = row.querySelector('input[name$="[unit_price]"]');
					if (priceInput && item.unit_price != null) priceInput.value = String(item.unit_price);
					const discInput = row.querySelector('input[name$="[discount_pct]"]');
					if (discInput && item.discount_pct != null) discInput.value = String(item.discount_pct);
				}

				this._ensureRepeaterOptions(editorEl);
			} finally {
				this._filling = false;
			}

			this._recomputeSummary(editorEl);
		} catch (_) {
			if (ver === this._editorVer && editorEl.isConnected) {
				this._toast('error', 'error');
			}
		}
	};

	MeridianOrders.prototype._runValidation = function (form) {
		this._validationToast = null;
		const rel = this._relations();
		if (!rel || !rel.isLoaded('orders') || !rel.isLoaded('customers') || !rel.isLoaded('products')) {
			this._validationToast = ['error', 'error'];
			return;
		}

		const excludeId = this._editingOrder?.id || '';
		const orderNumberEl = form.elements.order_number;
		if (orderNumberEl) {
			orderNumberEl.value = orderNumberEl.value.trim();
			dispatch(orderNumberEl, 'ashlar-validate:clear-custom', { error: 'order_number_taken' });
			if (hasDuplicateOrderNumber(rel.records('orders'), orderNumberEl.value, excludeId)) {
				dispatch(orderNumberEl, 'ashlar-validate:set-custom', { error: 'order_number_taken' });
			}
		}

		const createdEl = form.elements.created_at;
		const deliveryEl = form.elements.expected_delivery_at;
		if (deliveryEl) {
			dispatch(deliveryEl, 'ashlar-validate:clear-custom', { error: 'delivery_before_created' });
			if (createdEl?.value && deliveryEl.value && deliveryEl.value < createdEl.value) {
				dispatch(deliveryEl, 'ashlar-validate:set-custom', { error: 'delivery_before_created' });
			}
		}

		const customerId = form.elements.customer_id?.value || '';
		const statusEl = form.elements.status;
		const customer = rel.records('customers').find((c) => c.id === customerId) || null;
		if (statusEl) {
			dispatch(statusEl, 'ashlar-validate:clear-custom', { error: 'customer_suspended' });
			if (!canTransitionOrderForCustomer(customer, statusEl.value, this._editingOrder)) {
				dispatch(statusEl, 'ashlar-validate:set-custom', { error: 'customer_suspended' });
				this._validationToast = ['suspended', 'warn'];
			}
		}

		const draftRows = this._readDraftRows(form);
		const productsById = new Map(rel.records('products').map((p) => [p.id, p]));
		const savedItemsById = new Map((this._editingItems || []).map((i) => [i.id, i]));
		const validation = validateOrderItemsDraft(draftRows, productsById, savedItemsById);

		for (const row of draftRows) {
			if (row.productSelect) dispatch(row.productSelect, 'ashlar-validate:clear-custom', { error: 'product_inactive' });
		}
		for (const rowIdx of validation.inactiveRows) {
			const sel = draftRows[rowIdx]?.productSelect;
			if (sel) dispatch(sel, 'ashlar-validate:set-custom', { error: 'product_inactive' });
			if (!this._validationToast) this._validationToast = ['inactive-product', 'warn'];
		}
		if (validation.emptyItems && !this._validationToast) {
			this._validationToast = ['empty-items', 'warn'];
		}
	};

	MeridianOrders.prototype._waitForCreatedOrder = function () {
		const layer = this._layer();
		const signal = this._ac.signal;
		return new Promise((resolve, reject) => {
			if (!layer) return reject(new Error('Data layer unavailable'));
			const ac = new AbortController();
			const cleanup = () => ac.abort();
			if (signal.aborted) return reject(new Error('Destroyed'));
			signal.addEventListener('abort', () => {
				cleanup();
				reject(new Error('Destroyed'));
			}, { once: true, signal: ac.signal });
			layer.addEventListener('ashlar-data-store:updated', ({ detail: d }) => {
				if (d?.store !== 'meridian_orders') return;
				if (d.previous?.id?.startsWith('_temp_') && d.record?.id && !d.record.id.startsWith('_temp_')) {
					cleanup();
					resolve(d.record);
				}
			}, { signal: ac.signal });
			layer.addEventListener('ashlar-data-store:mutation-error', ({ detail: d }) => {
				if (d?.store === 'meridian_orders' && (d.action === 'create' || d.action === 'update')) {
					cleanup();
					reject(d.error || new Error('Order mutation failed'));
				}
			}, { signal: ac.signal });
		});
	};

	MeridianOrders.prototype._handleSubmit = async function (form) {
		if (this._saving) return;
		const rel = this._relations();
		if (!rel || !rel.isLoaded('orders') || !rel.isLoaded('customers') || !rel.isLoaded('products')) {
			this._toast('error', 'error');
			return;
		}

		const orderNumber = (form.elements.order_number?.value || '').trim();
		const customerId = form.elements.customer_id?.value || '';
		const createdAt = form.elements.created_at?.value || '';
		const expectedDeliveryAt = form.elements.expected_delivery_at?.value || '';
		const status = form.elements.status?.value || 'Draft';
		const notes = form.elements.notes?.value || '';
		const excludeId = this._editingOrder?.id || '';

		if (!orderNumber || hasDuplicateOrderNumber(rel.records('orders'), orderNumber, excludeId)) {
			this._preserveNewDraft(form);
			this._toast('error', 'error');
			return;
		}
		if (createdAt && expectedDeliveryAt && expectedDeliveryAt < createdAt) {
			this._preserveNewDraft(form);
			this._toast('error', 'error');
			return;
		}
		const customer = rel.records('customers').find((c) => c.id === customerId) || null;
		if (!canTransitionOrderForCustomer(customer, status, this._editingOrder)) {
			this._preserveNewDraft(form);
			this._toast('suspended', 'warn');
			return;
		}

		const draftRows = this._readDraftRows(form);
		const productsById = new Map(rel.records('products').map((p) => [p.id, p]));
		const savedItemsById = new Map((this._editingItems || []).map((i) => [i.id, i]));
		const validation = validateOrderItemsDraft(draftRows, productsById, savedItemsById);
		if (!validation.ok) {
			this._preserveNewDraft(form);
			if (validation.inactiveRows.length) this._toast('inactive-product', 'warn');
			else if (validation.emptyItems) this._toast('empty-items', 'warn');
			else this._toast('error', 'error');
			return;
		}

		const submitBtn = form.querySelector('button[type="submit"]');
		this._saving = true;
		if (submitBtn) {
			submitBtn.disabled = true;
			submitBtn.setAttribute('aria-busy', 'true');
		}

		try {
			const fin = computeOrderFinancials({ status }, validation.normalizedItems, this._editingPayments || []);
			const orderData = {
				order_number: orderNumber,
				customer_id: customerId,
				created_at: createdAt,
				expected_delivery_at: expectedDeliveryAt,
				status,
				notes,
				...fin
			};
			const ordersCoord = this.dom.querySelector('#orders');
			const itemsCoord = this.dom.querySelector('#order_items-coordinator');
			const layer = this._layer();

			if (!this._editingOrder) {
				const createdPromise = this._waitForCreatedOrder();
				dispatch(ordersCoord, 'ashlar-data-coordinator:request-create', { data: orderData });
				const created = await createdPromise;
				const newOrderId = created.id;

				for (const item of validation.normalizedItems) {
					dispatch(itemsCoord, 'ashlar-data-coordinator:request-create', {
						data: {
							order_id: newOrderId,
							product_id: item.product_id,
							quantity: item.quantity,
							unit_price: item.unit_price,
							discount_pct: item.discount_pct,
							line_total: item.line_total
						}
					});
				}
				await layer?.meridianLocalPersistence?.settled;
				await this._ledgerDomain()?.meridianLedgerRollups?.settled;
				try { localStorage.removeItem(form.ashlarAutosave?.key); } catch (_) {}
				this._toast('created', 'success');
				this._saving = false;
				window.Ashlar.router.navigate('/orders/' + newOrderId);
				return;
			}

			const orderId = this._editingOrder.id;
			const { toCreate, toUpdate, toDeleteIds } = diffOrderItems(this._editingItems, validation.normalizedItems, orderId);
			if (toDeleteIds.length > 0 && itemsCoord) {
				dispatch(itemsCoord, 'ashlar-data-coordinator:request-bulk-delete', { ids: toDeleteIds });
			}
			for (const patch of toUpdate) {
				dispatch(itemsCoord, 'ashlar-data-coordinator:request-update', patch);
			}
			for (const data of toCreate) {
				dispatch(itemsCoord, 'ashlar-data-coordinator:request-create', { data });
			}
			dispatch(ordersCoord, 'ashlar-data-coordinator:request-update', { id: orderId, data: orderData });

			await layer?.meridianLocalPersistence?.settled;
			await this._ledgerDomain()?.meridianLedgerRollups?.settled;
			try { localStorage.removeItem(form.ashlarAutosave?.key); } catch (_) {}
			this._toast('updated', 'success');
			this._saving = false;
			window.Ashlar.router.navigate('/orders/' + orderId);
		} catch (_) {
			this._saving = false;
			if (submitBtn?.isConnected) {
				submitBtn.disabled = false;
				submitBtn.removeAttribute('aria-busy');
			}
			this._toast('error', 'error');
		}
	};

	MeridianOrders.prototype.destroy = function () {
		this._customersVer++;
		this._editorVer++;
		this._ac.abort();
		delete this.dom.meridianOrders;
	};

	function MeridianOrdersDirectory(dom) {
		this.dom = dom;
		defineAttrs(this, dom, DIR_ATTR_SPEC);
		const values = hashFilterDecode(hashGet('orders-customer'))?.values || [];
		if (values.length) {
			syncCustomersFilter(
				dom,
				dom.querySelector('#order-customer-filter'),
				values.map((id) => ({ id, company_name: id })),
				values
			);
		}
		dispatch(dom, 'meridian-orders:directory-ready', {});
	}

	MeridianOrdersDirectory.prototype.destroy = function () {
		delete this.dom.meridianOrdersDirectory;
	};

	function MeridianOrderEditor(dom) {
		this.dom = dom;
		defineAttrs(this, dom, EDITOR_ATTR_SPEC);
		dispatch(dom, 'meridian-orders:editor-ready', {});
	}

	MeridianOrderEditor.prototype.destroy = function () {
		delete this.dom.meridianOrderEditor;
	};

	registerComponent('data-meridian-orders', 'meridianOrders', MeridianOrders, 'meridian-orders', {
		attributes: MAIN_ATTRIBUTES
	});
	registerComponent('data-meridian-orders-directory', 'meridianOrdersDirectory', MeridianOrdersDirectory, 'meridian-orders-directory', {
		attributes: DIR_ATTRIBUTES
	});
	registerComponent('data-meridian-order-editor', 'meridianOrderEditor', MeridianOrderEditor, 'meridian-order-editor', {
		attributes: EDITOR_ATTRIBUTES
	});
})();
