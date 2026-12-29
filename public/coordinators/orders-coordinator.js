/**
 * Meridian Operations — Orders UI Coordinator (`data-meridian-orders`)
 * §9.5: 1) Cross-field search, hashed customer filter, protected delete + child item cascade,
 * detail query scoping, quick status transitions, shared new/edit form with historical price &
 * legacy product preservation, autosave drafts, custom validation, atomic line-item diffing,
 * and toasts for `/orders`, `/orders/new`, `/orders/:id`, and `/orders/:id/edit`.
 * 2) Multi-record line-item diffing, Suspended-customer guards, Active-product enforcement,
 * and cross-field search over `customer_name` need lightweight event coordination.
 * 3) Listens on `this.dom` (+ `window` capture guard for cold-boot autosave) for search, table/list,
 * options, validate, submit, autosave, repeater, input/change/click, row-action, store & nav events.
 * 4) Dispatches CQS `request-create/update/delete/bulk-delete`, `synced`, `options:request-data`,
 * `repeater:request-add`, `validate:set/clear-custom`, `toast:enqueue`, and calls `fill`/`ashlarFill`.
 * 5) Zero `document.*`, `createElement`/`innerHTML`, direct store writes, or UI text in JS.
 */
import { message } from '../models/messages.js';
import {
	isApprovalOrderStatus, hasDuplicateOrderNumber, suggestNextOrderNumber,
	canTransitionOrderForCustomer, validateOrderItemsDraft, diffOrderItems,
	computeLineTotal, computeOrderFinancials
} from '../models/ledger-model.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const {
		registerComponent, defineAttrs, attrSpec, dispatch, fill, ashlarFill,
		populateForm, serializeForm, hashGet, hashSet, hashFilterDecode, hashFilterEncode
	} = window.Ashlar;

	const SEARCH_FIELDS = ['id', 'order_number', 'customer_id', 'customer_name', 'status', 'payment_status', 'notes'];
	const AUTOSAVE_EXCLUDE = '[data-ashlar-autosave-exclude], input[type="password"]';
	const REPEATER_KEY_RE = /^order_items\[(\d+)\]\[/;
	const EDIT_ROUTE_RE = /^\/orders\/([^/]+)\/edit$/;
	const NEW_ROUTE_RE = /^\/orders\/new$/;

	const MAIN_ATTRIBUTES = { 'data-meridian-orders': { type: 'marker', description: 'Coordinates Orders routes, validation guards, line-item persistence and toasts' } };
	const DIR_ATTRIBUTES = { 'data-meridian-orders-directory': { type: 'marker', description: 'Pre-seeds hashed customer filter checkboxes before filter initializes' } };
	const EDITOR_ATTRIBUTES = { 'data-meridian-order-editor': { type: 'marker', description: 'Signals Order creation/edit form readiness for initialization' } };

	const tokenize = (s) => String(s || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
	const matchesRow = (r, tokens) => tokens.every((t) => SEARCH_FIELDS.some((k) => String(r?.[k] ?? '').toLowerCase().includes(t)));
	const addDaysIso = (iso, days) => {
		const parts = String(iso || '').split('-').map(Number);
		return parts.length === 3 && parts.every(Number.isFinite)
			? new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days)).toISOString().slice(0, 10)
			: '';
	};
	const clearSelectValues = (root) => root.querySelectorAll('select[data-ashlar-value]').forEach((s) => s.removeAttribute('data-ashlar-value'));
	const setSelectValue = (sel, val) => (val ? sel.setAttribute('data-ashlar-value', val) : sel.removeAttribute('data-ashlar-value'));
	const writeDraft = (form, raw) => { if (form.ashlarAutosave?.key && raw != null) try { localStorage.setItem(form.ashlarAutosave.key, raw); } catch (_) {} };
	const removeDraft = (form) => { try { localStorage.removeItem(form.ashlarAutosave?.key); } catch (_) {} };

	function expandRepeaterRows(form, data) {
		let maxIdx = -1;
		for (const key of Object.keys(data)) {
			const m = key.match(REPEATER_KEY_RE);
			if (m) maxIdx = Math.max(maxIdx, parseInt(m[1], 10));
		}
		const repeater = form.querySelector('#order-items-repeater');
		if (!repeater?.ashlarRepeater || maxIdx < 0) return;
		const targetCount = maxIdx + 1;
		let prev = -1;
		while (repeater.ashlarRepeater.count < targetCount && repeater.ashlarRepeater.count < 200) {
			if (repeater.ashlarRepeater.count === prev) break;
			prev = repeater.ashlarRepeater.count;
			dispatch(repeater, 'ashlar-repeater:request-add', { focus: false });
		}
	}

	function syncRestoredSelects(form, data, snapshot) {
		const customerSelect = form.elements.customer_id;
		if (customerSelect) setSelectValue(customerSelect, String(data.customer_id ?? customerSelect.value ?? ''));
		for (const row of form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]')) {
			const productSelect = row.querySelector('select[name$="[product_id]"]');
			if (!productSelect) continue;
			const val = String(data[productSelect.name] ?? productSelect.value ?? '');
			setSelectValue(productSelect, val);
			row.setAttribute('data-meridian-last-product-id', val);
		}
		if (snapshot) writeDraft(form, snapshot);
	}

	function syncCustomersFilter(root, filter, customers, selected) {
		const tpl = root.querySelector('template[data-ashlar-template="order-customer-option"]');
		if (!tpl || !filter) return;
		const ids = new Set(customers.map((c) => c.id));
		const existing = new Map(Array.from(filter.querySelectorAll('[data-ashlar-filter-value]'), (el) => [el.getAttribute('data-ashlar-filter-value'), el]));
		for (const [id, el] of existing) if (!ids.has(id)) el.closest('li')?.remove();
		for (const cus of customers) {
			const input = existing.get(cus.id);
			if (input) {
				const span = input.closest('li')?.querySelector('[data-ashlar-field="company_name"]');
				if (span && span.textContent !== cus.company_name) span.textContent = cus.company_name;
				input.checked = selected.includes(cus.id);
				continue;
			}
			const node = tpl.content.cloneNode(true);
			fill(node, cus);
			const el = node.querySelector('input');
			if (el) el.checked = selected.includes(cus.id);
			filter.append(node);
		}
	}

	// Capture hashed customer filter before AshlarFilter boots and clears unmatched checkboxes.
	let bootCustomerValues = window.location.pathname === '/orders' ? (hashFilterDecode(hashGet('orders-customer'))?.values || null) : null;

	// If AshlarAutosave runs while include.js holds defer MeridianOrders mounting,
	// cancel the premature truncated restore and stash the draft for _initEditor().
	let pendingAutosave = null;
	window.addEventListener('ashlar-autosave:before-restore', (e) => {
		const form = e.target;
		if (!form?.matches?.('#order-form') || form.closest('#meridian-shell')?.meridianOrders) return;
		e.preventDefault();
		const path = window.Ashlar.router?.current?.()?.path || window.location.pathname || '';
		if (NEW_ROUTE_RE.test(path) && e.detail?.data && typeof e.detail.data === 'object' && !Array.isArray(e.detail.data)) {
			pendingAutosave = { path, data: e.detail.data };
		}
	}, true);

	function MeridianOrders(dom) {
		this.dom = dom;
		defineAttrs(this, dom, attrSpec(MAIN_ATTRIBUTES));
		this._customersVer = this._editorVer = 0;
		this._editingOrder = null;
		this._editingItems = [];
		this._editingPayments = [];
		this._filling = this._restoringAutosave = this._saving = false;
		this._restoringSnapshot = this._validationToast = null;
		this._pendingDeletes = new Set();
		this._ac = new AbortController();

		const { signal } = this._ac;
		const on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });
		const isOrderForm = (el) => Boolean(el?.matches?.('#order-form'));
		const emitRefresh = (target) => dispatch(target, 'ashlar-data-store:synced', {
			store: 'meridian_orders', added: 0, deleted: 0, changed: true, meta: { presenterRefresh: true }
		});

		// Directory: cross-field search (Order Number + Customer Company Name)
		on('ashlar-search:change', (e) => {
			if (e.target?.id !== 'orders') return;
			e.preventDefault();
			e.stopImmediatePropagation();
			emitRefresh(e.target);
		}, true);
		on('ashlar-table:set-data', (e) => {
			if (e.target?.id !== 'orders-table' || !Array.isArray(e.detail?.data)) return;
			const term = (dom.querySelector('#orders')?.getAttribute('data-ashlar-search') || '').trim();
			const tokens = tokenize(term);
			if (!tokens.length) return;
			const rows = e.detail.data.filter((row) => matchesRow(row, tokens));
			e.detail.data = rows;
			e.detail.filtered = rows.length;
			e.detail.search = term;
		}, true);

		for (const ev of ['ashlar-list:request-data', 'ashlar-table:request-data']) on(ev, (e) => this._scopeQuery(e), true);

		// Repeater product options filtering (Active + row's saved legacy product)
		on('ashlar-options:set-data', (e) => {
			if (!e.target?.matches?.('#order-items-repeater select[name$="[product_id]"]') || !e.detail) return;
			const savedProductId = e.target.closest('[data-ashlar-repeater-item]')?.getAttribute('data-meridian-saved-product-id') || '';
			e.detail.data = (e.detail.data || []).filter((p) => p && (p.status === 'Active' || (savedProductId && p.id === savedProductId)));
			const savedVal = e.target.getAttribute('data-ashlar-value') || '';
			if (savedVal && !e.target.value) e.target.setAttribute('data-ashlar-value', savedVal);
		}, true);

		// Directory: protected delete (paid blocked via relations guard; unpaid cascades items)
		on('ashlar-table:row-action', (e) => {
			if (e.target?.id !== 'orders-table' || e.detail?.action !== 'delete' || !e.detail.id) return;
			const id = e.detail.id;
			if (this._pendingDeletes.has(id)) return;
			const rel = this._relations();
			if (!rel?.isLoaded('payments') || !rel.isLoaded('order_items')) return this._toast('error', 'error');
			this._pendingDeletes.add(id);
			const ordersCoord = dom.querySelector('#orders');
			if (!rel.records('payments').some((p) => p.order_id === id)) {
				const itemIds = rel.records('order_items').filter((i) => i.order_id === id).map((i) => i.id);
				const itemsCoord = dom.querySelector('#order_items-coordinator');
				if (itemIds.length && itemsCoord) dispatch(itemsCoord, 'ashlar-data-coordinator:request-bulk-delete', { ids: itemIds });
			}
			dispatch(ordersCoord, 'ashlar-data-coordinator:request-delete', { id });
		});

		on('click', (e) => {
			const clearBtn = e.target.closest?.('#order-form [data-ashlar-autosave-clear]');
			if (clearBtn) {
				pendingAutosave = null;
				const form = clearBtn.closest('#order-form');
				if (form) queueMicrotask(() => {
					if (!form.isConnected) return;
					const route = this._editorRoute();
					if (!route || route.isEdit) return;
					this._filling = true;
					try {
						clearSelectValues(form);
						for (const row of form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]')) {
							row.removeAttribute('data-meridian-saved-product-id');
							row.setAttribute('data-meridian-last-product-id', '');
						}
						ashlarFill(form, null);
						this._seedNewDefaults(form);
					} finally { this._filling = false; }
					const editorEl = form.closest('#order-editor');
					if (editorEl) this._recomputeSummary(editorEl);
				});
				return;
			}
			const statusBtn = e.target.closest?.('[data-meridian-order-status]');
			if (statusBtn) this._handleQuickStatus(statusBtn);
		});

		// Form: autosave lifecycle
		on('ashlar-autosave:before-restore', (e) => {
			if (!isOrderForm(e.target)) return;
			const route = this._editorRoute();
			if (!route || route.isEdit || !e.detail?.data || typeof e.detail.data !== 'object' || Array.isArray(e.detail.data)) {
				this._restoringSnapshot = null;
				return e.preventDefault();
			}
			delete e.detail.data.id; delete e.detail.data._method;
			expandRepeaterRows(e.target, e.detail.data);
			try { this._restoringSnapshot = JSON.stringify(e.detail.data); } catch (_) { this._restoringSnapshot = null; }
			this._restoringAutosave = true;
		});
		on('ashlar-autosave:restored', (e) => {
			if (!isOrderForm(e.target)) return;
			syncRestoredSelects(e.target, e.detail?.data || {}, this._restoringSnapshot);
			this._restoringSnapshot = null;
			this._restoringAutosave = false;
			const editorEl = e.target.closest('#order-editor');
			if (editorEl) this._recomputeSummary(editorEl);
		});
		on('ashlar-autosave:saved', (e) => {
			if (!isOrderForm(e.target)) return;
			const route = this._editorRoute();
			if (!route || route.isEdit) removeDraft(e.target);
		});

		// Form: repeater add/remove & live totals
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
			if (e.target?.id === 'order-items-repeater') {
				const editorEl = e.target.closest('#order-editor');
				if (editorEl) this._recomputeSummary(editorEl);
			}
		});
		on('input', (e) => {
			if (!e.target) return;
			if (e.target.id === 'order-number') return dispatch(e.target, 'ashlar-validate:clear-custom', { error: 'order_number_taken' });
			const editorEl = e.target.closest?.('#order-items-repeater')?.closest('#order-editor');
			if (editorEl) this._recomputeSummary(editorEl);
		});
		on('change', (e) => this._onChange(e.target));

		// Form: validation & atomic multi-store save
		on('ashlar-validate:request-validate', (e) => { if (isOrderForm(e.target)) this._validateForm(e.target); }, true);
		on('submit', (e) => {
			if (!isOrderForm(e.target)) return;
			const rel = this._relations();
			if (!rel?.isLoaded('orders') || !rel.isLoaded('customers') || !rel.isLoaded('products')) {
				this._validationToast = ['error', 'error'];
				e.preventDefault();
			}
		}, true);
		on('submit', (e) => {
			if (!isOrderForm(e.target)) return;
			if (e.defaultPrevented) {
				this._preserveNewDraft(e.target);
				if (this._validationToast) { const [kind, type] = this._validationToast; this._validationToast = null; this._toast(kind, type); }
				return;
			}
			e.preventDefault();
			this._handleSubmit(e.target);
		});

		// Store events & route lifecycle
		for (const ev of ['created', 'updated']) {
			on('ashlar-data-store:' + ev, ({ detail: d }) => { if (d?.store === 'meridian_customers') this._refreshCustomers(); });
		}
		on('ashlar-data-store:deleted', ({ detail: d }) => {
			if (d?.store === 'meridian_customers') this._refreshCustomers();
			else if (d?.store === 'meridian_orders' && this._pendingDeletes.delete(d.id)) this._toast('deleted', 'success');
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
			const source = dom.querySelector('#orders-directory') && e.detail?.to !== '/orders' && dom.querySelector('#orders');
			if (!source) return;
			source.setAttribute('data-ashlar-search', '');
			for (const k of ['filters', 'sort-field', 'sort-direction']) source.removeAttribute('data-ashlar-data-coordinator-' + k);
		});

		for (const el of dom.querySelectorAll('#order-detail, [data-meridian-order-related]')) {
			const kind = el.hasAttribute('data-ashlar-list') ? 'list' : 'table';
			dispatch(el, 'ashlar-' + kind + ':request-data', { [kind]: el.getAttribute('data-ashlar-' + kind), filters: {}, sort: null, search: '' });
		}
		if (dom.querySelector('#order-customer-filter')) this._refreshCustomers();
		const ordersSource = dom.querySelector('#orders-table') && dom.querySelector('#orders');
		if ((ordersSource?.getAttribute('data-ashlar-search') || '').trim()) emitRefresh(ordersSource);
		const mountedEditor = dom.querySelector('#order-editor');
		if (mountedEditor) this._initEditor(mountedEditor);
	}

	MeridianOrders.prototype._layer = function () { return this.dom.querySelector('#meridian-data-layer'); };
	MeridianOrders.prototype._ledgerDomain = function () { return this.dom.querySelector('#meridian-ledger-domain'); };
	MeridianOrders.prototype._relations = function () { return this._layer()?.meridianRelations || null; };
	MeridianOrders.prototype._store = async function (storeId) {
		await this._layer()?.meridianLocalPersistence?.ready;
		return this.dom.querySelector('#' + storeId)?.ashlarDataStore || null;
	};
	MeridianOrders.prototype._toast = function (kind, type) {
		const root = this.dom.querySelector('#order-dict');
		if (root) dispatch(this.dom.ownerDocument.defaultView, 'ashlar-toast:enqueue', { type, title: message(root, 'order-' + kind + '-title'), message: message(root, 'order-' + kind + '-message') });
	};
	MeridianOrders.prototype._editorRoute = function () {
		const path = window.Ashlar.router?.current?.()?.path || this.dom.ownerDocument.defaultView.location.pathname || '';
		const editMatch = path.match(EDIT_ROUTE_RE);
		if (editMatch) return { isEdit: true, orderId: decodeURIComponent(editMatch[1]) };
		return NEW_ROUTE_RE.test(path) ? { isEdit: false, orderId: '' } : null;
	};
	MeridianOrders.prototype._preserveNewDraft = function (form) {
		const route = this._editorRoute();
		if (route && !route.isEdit && form.ashlarAutosave?.key) {
			try { writeDraft(form, JSON.stringify(serializeForm(form, { exclude: AUTOSAVE_EXCLUDE }))); } catch (_) {}
		}
	};

	MeridianOrders.prototype._onChange = function (target) {
		if (!target) return;
		const clearErr = (el, error) => el && dispatch(el, 'ashlar-validate:clear-custom', { error });
		if (target.id === 'order-created-at' || target.id === 'order-delivery-at') {
			return clearErr(this.dom.querySelector('#order-delivery-at'), 'delivery_before_created');
		}
		if (target.id === 'order-customer-id' || target.id === 'order-status') {
			if (target.id === 'order-customer-id') setSelectValue(target, target.value);
			clearErr(this.dom.querySelector('#order-customer-id'), 'customer_suspended');
			clearErr(this.dom.querySelector('#order-status'), 'customer_suspended');
			if (target.id === 'order-status') {
				const editorEl = target.closest('#order-editor');
				if (editorEl) this._recomputeSummary(editorEl);
			}
			return;
		}
		if (target.matches?.('#order-items-repeater select[name$="[product_id]"]')) {
			setSelectValue(target, target.value);
			clearErr(target, 'product_inactive');
			const row = target.closest('[data-ashlar-repeater-item]');
			if (!this._filling && !this._restoringAutosave && row && (target.value || '') !== (row.getAttribute('data-meridian-last-product-id') || '')) {
				row.setAttribute('data-meridian-last-product-id', target.value || '');
				const product = target.value && this._relations()?.records('products').find((p) => p.id === target.value);
				const priceInput = row.querySelector('input[name$="[unit_price]"]');
				if (product && priceInput) priceInput.value = String(product.sale_price);
			}
		}
		const editorEl = target.closest?.('#order-items-repeater')?.closest('#order-editor');
		if (editorEl) this._recomputeSummary(editorEl);
	};

	MeridianOrders.prototype._scopeQuery = function (e) {
		const id = window.Ashlar.router.current()?.params?.id || '';
		if (e.target.id === 'order-detail') { e.detail.filters = { id: [id] }; return; }
		const field = e.target.getAttribute('data-meridian-order-related');
		if (field === 'order_id') {
			e.detail.filters = { order_id: [id] };
			if (e.target.id === 'order-payments' && !e.detail.sort) e.detail.sort = { field: 'payment_date', direction: 'desc' };
		} else if (field === 'entity_url') {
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
		const customers = (this._relations()?.records('customers') || []).slice().sort((a, b) => String(a.company_name || '').localeCompare(String(b.company_name || '')));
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
		if (!rel?.isLoaded('orders') || !rel.isLoaded('customers') || !rel.isLoaded('order_items')) return this._toast('error', 'error');
		const order = rel.records('orders').find((o) => o.id === id);
		if (!order) return this._toast('missing', 'error');
		const customer = rel.records('customers').find((c) => c.id === order.customer_id);
		if (!canTransitionOrderForCustomer(customer, nextStatus, order)) return this._toast('suspended', 'warn');
		const items = rel.records('order_items').filter((i) => i.order_id === id);
		if (isApprovalOrderStatus(nextStatus) && !(items.length > 0 && items.every((i) => Number(i.quantity) > 0))) return this._toast('empty-items', 'warn');
		btn.disabled = true;
		try {
			dispatch(this.dom.querySelector('#orders'), 'ashlar-data-coordinator:request-update', { id: order.id, data: { status: nextStatus } });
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
		delete data.id; delete data._method;
		let snapshot = null;
		try { snapshot = JSON.stringify(data); } catch (_) {}
		this._restoringAutosave = this._filling = true;
		try {
			expandRepeaterRows(form, data);
			if (typeof populateForm === 'function') populateForm(form, data);
			syncRestoredSelects(form, data, snapshot);
		} finally {
			this._restoringAutosave = this._filling = false;
		}
	};

	MeridianOrders.prototype._seedNewDefaults = function (form) {
		const today = new Date().toISOString().slice(0, 10);
		if (form.elements.order_number && !form.elements.order_number.value) form.elements.order_number.value = suggestNextOrderNumber(this._relations()?.records('orders') || [], Number(today.slice(0, 4)) || 2026);
		if (form.elements.created_at && !form.elements.created_at.value) form.elements.created_at.value = today;
		if (form.elements.expected_delivery_at && !form.elements.expected_delivery_at.value) form.elements.expected_delivery_at.value = addDaysIso(form.elements.created_at?.value || today, 14);
	};

	MeridianOrders.prototype._ensureRepeaterOptions = function (editorEl) {
		const customerSelect = editorEl.querySelector('#order-customer-id');
		if (customerSelect) dispatch(customerSelect, 'ashlar-options:request-data', { options: 'customers' });
		for (const sel of editorEl.querySelectorAll('#order-items-repeater select[name$="[product_id]"]')) dispatch(sel, 'ashlar-options:request-data', { options: 'products' });
	};

	MeridianOrders.prototype._readDraftRows = function (form) {
		return Array.from(form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]'), (row) => {
			const productSelect = row.querySelector('select[name$="[product_id]"]');
			return {
				row,
				id: row.querySelector('[data-meridian-item-id]')?.value || '',
				product_id: productSelect?.value || productSelect?.getAttribute('data-ashlar-value') || '',
				quantity: row.querySelector('input[name$="[quantity]"]')?.value ?? '',
				unit_price: row.querySelector('input[name$="[unit_price]"]')?.value ?? '',
				discount_pct: row.querySelector('input[name$="[discount_pct]"]')?.value ?? '',
				productSelect
			};
		});
	};

	MeridianOrders.prototype._recomputeSummary = function (editorEl) {
		const form = editorEl.querySelector('#order-form');
		const summaryEl = editorEl.querySelector('#order-form-summary');
		if (!form || !summaryEl) return;
		const draftItems = this._readDraftRows(form).map((r) => {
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
		fill(summaryEl, computeOrderFinancials({ status: form.elements.status?.value || 'Draft' }, draftItems, this._editingPayments || []));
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
			this._editingOrder = null; this._editingItems = []; this._editingPayments = [];
			fill(editorEl, { is_new: true, is_edit: false, is_ready: true, is_missing: false, order_number: '', back_href: '/orders' });
			this._seedNewDefaults(form);
			if (pendingAutosave && NEW_ROUTE_RE.test(pendingAutosave.path)) {
				const draft = pendingAutosave.data; pendingAutosave = null;
				this._applyAutosaveDraft(form, draft);
			}
			this._ensureRepeaterOptions(editorEl);
			return this._recomputeSummary(editorEl);
		}

		pendingAutosave = null;
		try {
			const order = await (await this._store('meridian_orders'))?.getById(route.orderId);
			if (ver !== this._editorVer || !editorEl.isConnected) return;
			if (!order) {
				this._editingOrder = null; this._editingItems = []; this._editingPayments = [];
				fill(editorEl, { is_new: false, is_edit: true, is_ready: false, is_missing: true, order_number: route.orderId, back_href: '/orders' });
				return this._toast('missing', 'error');
			}
			const [itemsStore, paymentsStore] = await Promise.all([this._store('meridian_order_items'), this._store('meridian_payments')]);
			const [itemsRes, paymentsRes] = await Promise.all([
				itemsStore ? itemsStore.getAll({ filters: { order_id: [order.id] } }) : { data: [] },
				paymentsStore ? paymentsStore.getAll({ filters: { order_id: [order.id] } }) : { data: [] }
			]);
			if (ver !== this._editorVer || !editorEl.isConnected) return;

			const items = (itemsRes.data || []).slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
			this._editingOrder = order; this._editingItems = items; this._editingPayments = paymentsRes.data || [];
			fill(editorEl, { is_new: false, is_edit: true, is_ready: true, is_missing: false, order_number: order.order_number, back_href: '/orders/' + order.id });

			this._filling = true;
			try {
				if (form.elements.customer_id && order.customer_id) setSelectValue(form.elements.customer_id, String(order.customer_id));
				ashlarFill(form, { ...order, order_items: items });
				// Stamp legacy product markers and exact historical unit_price synchronously before async options hydration.
				const rowEls = form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]');
				for (let i = 0; i < rowEls.length && i < items.length; i++) {
					const row = rowEls[i], item = items[i];
					const idInput = row.querySelector('[data-meridian-item-id]');
					if (idInput) idInput.value = String(item.id);
					if (item.product_id) {
						row.setAttribute('data-meridian-saved-product-id', String(item.product_id));
						row.setAttribute('data-meridian-last-product-id', String(item.product_id));
						const productSelect = row.querySelector('select[name$="[product_id]"]');
						if (productSelect) setSelectValue(productSelect, String(item.product_id));
					}
					for (const field of ['quantity', 'unit_price', 'discount_pct']) {
						const input = row.querySelector(`input[name$="[${field}]"]`);
						if (input && item[field] != null) input.value = String(item[field]);
					}
				}
				this._ensureRepeaterOptions(editorEl);
			} finally { this._filling = false; }
			this._recomputeSummary(editorEl);
		} catch (_) {
			if (ver === this._editorVer && editorEl.isConnected) this._toast('error', 'error');
		}
	};

	MeridianOrders.prototype._validateForm = function (form) {
		this._validationToast = null;
		const rel = this._relations();
		if (!rel?.isLoaded('orders') || !rel.isLoaded('customers') || !rel.isLoaded('products')) {
			this._validationToast = ['error', 'error'];
			return { ok: false, toast: this._validationToast };
		}

		const clear = (el, error) => el && dispatch(el, 'ashlar-validate:clear-custom', { error });
		const set = (el, error) => el && dispatch(el, 'ashlar-validate:set-custom', { error });
		const excludeId = this._editingOrder?.id || '';
		let ok = true, toast = null;

		const orderNumberEl = form.elements.order_number;
		const orderNumber = (orderNumberEl?.value || '').trim();
		if (orderNumberEl) {
			orderNumberEl.value = orderNumber;
			clear(orderNumberEl, 'order_number_taken');
			if (hasDuplicateOrderNumber(rel.records('orders'), orderNumber, excludeId)) { set(orderNumberEl, 'order_number_taken'); ok = false; }
		}
		if (!orderNumber) ok = false;

		const createdAt = form.elements.created_at?.value || '';
		const deliveryEl = form.elements.expected_delivery_at;
		const expectedDeliveryAt = deliveryEl?.value || '';
		if (deliveryEl) {
			clear(deliveryEl, 'delivery_before_created');
			if (createdAt && expectedDeliveryAt && expectedDeliveryAt < createdAt) { set(deliveryEl, 'delivery_before_created'); ok = false; }
		}

		const customerId = form.elements.customer_id?.value || '';
		const statusEl = form.elements.status;
		const status = statusEl?.value || 'Draft';
		const customer = rel.records('customers').find((c) => c.id === customerId) || null;
		if (statusEl) {
			clear(statusEl, 'customer_suspended');
			if (!canTransitionOrderForCustomer(customer, status, this._editingOrder)) {
				set(statusEl, 'customer_suspended');
				ok = false; toast = ['suspended', 'warn'];
			}
		}

		const draftRows = this._readDraftRows(form);
		const productsById = new Map(rel.records('products').map((p) => [p.id, p]));
		const savedItemsById = new Map((this._editingItems || []).map((i) => [i.id, i]));
		const validation = validateOrderItemsDraft(draftRows, productsById, savedItemsById);
		for (const row of draftRows) clear(row.productSelect, 'product_inactive');
		for (const rowIdx of validation.inactiveRows) {
			set(draftRows[rowIdx]?.productSelect, 'product_inactive');
			toast ||= ['inactive-product', 'warn'];
		}
		if (validation.emptyItems) toast ||= ['empty-items', 'warn'];
		if (!validation.ok) ok = false;

		this._validationToast = toast;
		return {
			ok,
			toast,
			orderFields: { order_number: orderNumber, customer_id: customerId, created_at: createdAt, expected_delivery_at: expectedDeliveryAt, status, notes: form.elements.notes?.value || '' },
			normalizedItems: validation.normalizedItems
		};
	};

	MeridianOrders.prototype._waitForCreatedOrder = function () {
		const layer = this._layer(), signal = this._ac.signal;
		return new Promise((resolve, reject) => {
			if (!layer || signal.aborted) return reject(new Error(signal.aborted ? 'Destroyed' : 'Data layer unavailable'));
			const ac = new AbortController();
			signal.addEventListener('abort', () => { ac.abort(); reject(new Error('Destroyed')); }, { once: true, signal: ac.signal });
			layer.addEventListener('ashlar-data-store:updated', ({ detail: d }) => {
				if (d?.store === 'meridian_orders' && d.previous?.id?.startsWith('_temp_') && d.record?.id && !d.record.id.startsWith('_temp_')) {
					ac.abort(); resolve(d.record);
				}
			}, { signal: ac.signal });
			layer.addEventListener('ashlar-data-store:mutation-error', ({ detail: d }) => {
				if (d?.store === 'meridian_orders' && (d.action === 'create' || d.action === 'update')) {
					ac.abort(); reject(d.error || new Error('Order mutation failed'));
				}
			}, { signal: ac.signal });
		});
	};

	MeridianOrders.prototype._handleSubmit = async function (form) {
		if (this._saving) return;
		const check = this._validateForm(form);
		if (!check.ok) {
			this._preserveNewDraft(form);
			const [kind, type] = check.toast || ['error', 'error'];
			return this._toast(kind, type);
		}

		const submitBtn = form.querySelector('button[type="submit"]');
		this._saving = true;
		if (submitBtn) { submitBtn.disabled = true; submitBtn.setAttribute('aria-busy', 'true'); }
		try {
			const fin = computeOrderFinancials({ status: check.orderFields.status }, check.normalizedItems, this._editingPayments || []);
			const orderData = { ...check.orderFields, ...fin };
			const ordersCoord = this.dom.querySelector('#orders');
			const itemsCoord = this.dom.querySelector('#order_items-coordinator');
			const layer = this._layer();
			let targetOrderId;

			if (!this._editingOrder) {
				const createdPromise = this._waitForCreatedOrder();
				dispatch(ordersCoord, 'ashlar-data-coordinator:request-create', { data: orderData });
				targetOrderId = (await createdPromise).id;
				for (const item of check.normalizedItems) {
					const { id: _id, ...fields } = item;
					dispatch(itemsCoord, 'ashlar-data-coordinator:request-create', { data: { order_id: targetOrderId, ...fields } });
				}
			} else {
				targetOrderId = this._editingOrder.id;
				const { toCreate, toUpdate, toDeleteIds } = diffOrderItems(this._editingItems, check.normalizedItems, targetOrderId);
				if (toDeleteIds.length && itemsCoord) dispatch(itemsCoord, 'ashlar-data-coordinator:request-bulk-delete', { ids: toDeleteIds });
				for (const patch of toUpdate) dispatch(itemsCoord, 'ashlar-data-coordinator:request-update', patch);
				for (const data of toCreate) dispatch(itemsCoord, 'ashlar-data-coordinator:request-create', { data });
				dispatch(ordersCoord, 'ashlar-data-coordinator:request-update', { id: targetOrderId, data: orderData });
			}

			await layer?.meridianLocalPersistence?.settled;
			await this._ledgerDomain()?.meridianLedgerRollups?.settled;
			removeDraft(form);
			this._toast(this._editingOrder ? 'updated' : 'created', 'success');
			this._saving = false;
			window.Ashlar.router.navigate('/orders/' + targetOrderId);
		} catch (_) {
			this._saving = false;
			if (submitBtn?.isConnected) { submitBtn.disabled = false; submitBtn.removeAttribute('aria-busy'); }
			this._toast('error', 'error');
		}
	};

	MeridianOrders.prototype.destroy = function () { this._customersVer++; this._editorVer++; this._ac.abort(); delete this.dom.meridianOrders; };

	function MeridianOrdersDirectory(dom) {
		this.dom = dom;
		defineAttrs(this, dom, attrSpec(DIR_ATTRIBUTES));
		const values = hashFilterDecode(hashGet('orders-customer'))?.values || [];
		if (values.length) syncCustomersFilter(dom, dom.querySelector('#order-customer-filter'), values.map((id) => ({ id, company_name: id })), values);
		dispatch(dom, 'meridian-orders:directory-ready', {});
	}
	MeridianOrdersDirectory.prototype.destroy = function () { delete this.dom.meridianOrdersDirectory; };

	function MeridianOrderEditor(dom) {
		this.dom = dom;
		defineAttrs(this, dom, attrSpec(EDITOR_ATTRIBUTES));
		dispatch(dom, 'meridian-orders:editor-ready', {});
	}
	MeridianOrderEditor.prototype.destroy = function () { delete this.dom.meridianOrderEditor; };

	registerComponent('data-meridian-orders', 'meridianOrders', MeridianOrders, 'meridian-orders', { attributes: MAIN_ATTRIBUTES });
	registerComponent('data-meridian-orders-directory', 'meridianOrdersDirectory', MeridianOrdersDirectory, 'meridian-orders-directory', { attributes: DIR_ATTRIBUTES });
	registerComponent('data-meridian-order-editor', 'meridianOrderEditor', MeridianOrderEditor, 'meridian-order-editor', { attributes: EDITOR_ATTRIBUTES });
})();
