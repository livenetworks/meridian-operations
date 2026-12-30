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
import {
	isTempId, todayIso, getLayer, getRelations, getStore, awaitDataReady,
	clearSelects, setSelectValue, writeDraft, removeDraft, preserveNewDraft,
	captureBootFilter, reconcileHashedFilter, registerFilterSeed,
	resetCoordinatorQuery, reissueScopedRequests
} from './_ui-helpers.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, dispatch, fill, ashlarFill, populateForm } = window.Ashlar;
	const SEARCH_FIELDS = ['id', 'order_number', 'customer_id', 'customer_name', 'status', 'payment_status', 'notes'];
	const REPEATER_KEY_RE = /^order_items\[(\d+)\]\[/, EDIT_ROUTE_RE = /^\/orders\/([^/]+)\/edit$/, NEW_ROUTE_RE = /^\/orders\/new$/;
	const MAIN_ATTRIBUTES = { 'data-meridian-orders': { type: 'marker', description: 'Coordinates Orders routes, validation guards, line-item persistence and toasts' } };
	const EDITOR_ATTRIBUTES = { 'data-meridian-order-editor': { type: 'marker', description: 'Signals Order creation/edit form readiness for initialization' } };
	const CUSTOMER_FILTER = { sel: '#order-customer-filter', hashKey: 'orders-customer', fk: 'customer_id', valKey: 'id', labelKey: 'company_name', tpl: 'order-customer-option' };
	const bootCustomers = captureBootFilter((p) => p === '/orders', CUSTOMER_FILTER.hashKey);
	const tokenize = (s) => String(s || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
	const matchesRow = (r, tokens) => tokens.every((t) => SEARCH_FIELDS.some((k) => String(r?.[k] ?? '').toLowerCase().includes(t)));
	const addDaysIso = (iso, days) => { const p = String(iso || '').split('-').map(Number); return p.length === 3 && p.every(Number.isFinite) ? new Date(Date.UTC(p[0], p[1] - 1, p[2] + days)).toISOString().slice(0, 10) : ''; };

	function expandRepeaterRows(form, data) {
		let maxIdx = -1;
		for (const key of Object.keys(data)) { const m = key.match(REPEATER_KEY_RE); if (m) maxIdx = Math.max(maxIdx, parseInt(m[1], 10)); }
		const repeater = form.querySelector('#order-items-repeater');
		if (!repeater?.ashlarRepeater || maxIdx < 0) return;
		for (let prev = -1; repeater.ashlarRepeater.count < maxIdx + 1 && repeater.ashlarRepeater.count < 200 && repeater.ashlarRepeater.count !== prev;) {
			prev = repeater.ashlarRepeater.count; dispatch(repeater, 'ashlar-repeater:request-add', { focus: false });
		}
	}

	function syncRestoredSelects(form, data, snapshot) {
		if (form.elements.customer_id) setSelectValue(form.elements.customer_id, String(data.customer_id ?? form.elements.customer_id.value ?? ''));
		for (const row of form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]')) {
			const sel = row.querySelector('select[name$="[product_id]"]'); if (!sel) continue;
			const val = String(data[sel.name] ?? sel.value ?? '');
			setSelectValue(sel, val); row.setAttribute('data-meridian-last-product-id', val);
		}
		if (snapshot) writeDraft(form, snapshot);
	}

	// Cancel premature truncated autosave restore while include.js defers MeridianOrders mounting.
	let pendingAutosave = null;
	window.addEventListener('ashlar-autosave:before-restore', (e) => {
		if (!e.target?.matches?.('#order-form') || e.target.closest('#meridian-shell')?.meridianOrders) return;
		e.preventDefault();
		const path = window.Ashlar.router?.current?.()?.path || window.location.pathname || '';
		if (NEW_ROUTE_RE.test(path) && e.detail?.data && typeof e.detail.data === 'object' && !Array.isArray(e.detail.data)) pendingAutosave = { path, data: e.detail.data };
	}, true);

	function MeridianOrders(dom) {
		this.dom = dom; defineAttrs(this, dom, attrSpec(MAIN_ATTRIBUTES));
		this._customersVer = this._editorVer = 0; this._editingOrder = null; this._editingItems = []; this._editingPayments = [];
		this._filling = this._restoringAutosave = this._saving = false; this._restoringSnapshot = this._validationToast = null;
		this._pendingDeletes = new Set(); this._ac = new AbortController();

		const { signal } = this._ac, on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });
		const isOrderForm = (el) => Boolean(el?.matches?.('#order-form'));
		const emitRefresh = (target) => dispatch(target, 'ashlar-data-store:synced', { store: 'meridian_orders', added: 0, deleted: 0, changed: true, meta: { presenterRefresh: true } });
		const recomputeFrom = (el) => { const ed = el?.closest?.('#order-editor'); if (ed) this._recomputeSummary(ed); };

		on('ashlar-search:change', (e) => { if (e.target?.id === 'orders') { e.preventDefault(); e.stopImmediatePropagation(); emitRefresh(e.target); } }, true);
		on('ashlar-table:set-data', (e) => {
			if (e.target?.id !== 'orders-table' || !Array.isArray(e.detail?.data)) return;
			const term = (dom.querySelector('#orders')?.getAttribute('data-ashlar-search') || '').trim(), tokens = tokenize(term);
			if (!tokens.length) return;
			const rows = e.detail.data.filter((row) => matchesRow(row, tokens));
			Object.assign(e.detail, { data: rows, filtered: rows.length, search: term });
		}, true);
		for (const ev of ['ashlar-list:request-data', 'ashlar-table:request-data']) on(ev, (e) => this._scopeQuery(e), true);
		on('ashlar-options:set-data', (e) => {
			if (!e.target?.matches?.('#order-items-repeater select[name$="[product_id]"]') || !e.detail) return;
			const savedId = e.target.closest('[data-ashlar-repeater-item]')?.getAttribute('data-meridian-saved-product-id') || '';
			e.detail.data = (e.detail.data || []).filter((p) => p && (p.status === 'Active' || (savedId && p.id === savedId)));
			const savedVal = e.target.getAttribute('data-ashlar-value') || '';
			if (savedVal && !e.target.value) e.target.setAttribute('data-ashlar-value', savedVal);
		}, true);
		on('ashlar-table:row-action', (e) => {
			const id = e.target?.id === 'orders-table' && e.detail?.action === 'delete' && e.detail.id;
			if (!id || this._pendingDeletes.has(id)) return;
			const rel = getRelations(dom);
			if (!rel?.isLoaded('payments') || !rel.isLoaded('order_items')) return this._toast('error', 'error');
			this._pendingDeletes.add(id);
			if (!rel.records('payments').some((p) => p.order_id === id)) {
				const ids = rel.records('order_items').filter((i) => i.order_id === id).map((i) => i.id);
				const itemsCoord = dom.querySelector('#order_items-coordinator');
				if (ids.length && itemsCoord) dispatch(itemsCoord, 'ashlar-data-coordinator:request-bulk-delete', { ids });
			}
			dispatch(dom.querySelector('#orders'), 'ashlar-data-coordinator:request-delete', { id });
		});
		on('click', (e) => {
			const clearBtn = e.target.closest?.('#order-form [data-ashlar-autosave-clear]');
			if (clearBtn) {
				pendingAutosave = null; const form = clearBtn.closest('#order-form');
				if (form) queueMicrotask(() => {
					const route = form.isConnected && this._editorRoute();
					if (!route || route.isEdit) return;
					this._filling = true;
					try {
						clearSelects(form);
						for (const row of form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]')) { row.removeAttribute('data-meridian-saved-product-id'); row.setAttribute('data-meridian-last-product-id', ''); }
						ashlarFill(form, null); this._seedNewDefaults(form);
					} finally { this._filling = false; }
					recomputeFrom(form);
				});
				return;
			}
			const statusBtn = e.target.closest?.('[data-meridian-order-status]');
			if (statusBtn) this._handleQuickStatus(statusBtn);
		});
		on('ashlar-autosave:before-restore', (e) => {
			if (!isOrderForm(e.target)) return;
			const route = this._editorRoute();
			if (!route || route.isEdit || !e.detail?.data || typeof e.detail.data !== 'object' || Array.isArray(e.detail.data)) { this._restoringSnapshot = null; return e.preventDefault(); }
			delete e.detail.data.id; delete e.detail.data._method; expandRepeaterRows(e.target, e.detail.data);
			try { this._restoringSnapshot = JSON.stringify(e.detail.data); } catch (_) { this._restoringSnapshot = null; }
			this._restoringAutosave = true;
		});
		on('ashlar-autosave:restored', (e) => {
			if (!isOrderForm(e.target)) return;
			syncRestoredSelects(e.target, e.detail?.data || {}, this._restoringSnapshot);
			this._restoringSnapshot = null; this._restoringAutosave = false; recomputeFrom(e.target);
		});
		on('ashlar-autosave:saved', (e) => { const route = isOrderForm(e.target) && this._editorRoute(); if (isOrderForm(e.target) && (!route || route.isEdit)) removeDraft(e.target); });
		on('ashlar-repeater:added', (e) => {
			if (e.target?.id !== 'order-items-repeater') return;
			if (e.detail?.item && !this._filling && !this._restoringAutosave) { e.detail.item.removeAttribute('data-meridian-saved-product-id'); e.detail.item.setAttribute('data-meridian-last-product-id', ''); }
			recomputeFrom(e.target);
		});
		on('ashlar-repeater:removed', (e) => { if (e.target?.id === 'order-items-repeater') recomputeFrom(e.target); });
		on('input', (e) => {
			if (e.target?.id === 'order-number') return dispatch(e.target, 'ashlar-validate:clear-custom', { error: 'order_number_taken' });
			recomputeFrom(e.target?.closest?.('#order-items-repeater'));
		});
		on('change', (e) => this._onChange(e.target));
		on('ashlar-validate:request-validate', (e) => { if (isOrderForm(e.target)) this._validateForm(e.target); }, true);
		on('submit', (e) => {
			const rel = isOrderForm(e.target) && getRelations(dom);
			if (isOrderForm(e.target) && (!rel?.isLoaded('orders') || !rel.isLoaded('customers') || !rel.isLoaded('products'))) { this._validationToast = ['error', 'error']; e.preventDefault(); }
		}, true);
		on('submit', (e) => {
			if (!isOrderForm(e.target)) return;
			if (e.defaultPrevented) {
				preserveNewDraft(e.target, this._editorRoute()?.isEdit ?? true);
				if (this._validationToast) { const [k, t] = this._validationToast; this._validationToast = null; this._toast(k, t); }
				return;
			}
			e.preventDefault(); this._handleSubmit(e.target);
		});
		for (const ev of ['created', 'updated']) on('ashlar-data-store:' + ev, ({ detail: d }) => { if (d?.store === 'meridian_customers') this._refreshCustomers(); });
		on('ashlar-data-store:deleted', ({ detail: d }) => {
			if (d?.store === 'meridian_customers') this._refreshCustomers();
			else if (d?.store === 'meridian_orders' && this._pendingDeletes.delete(d.id)) this._toast('deleted', 'success');
		});
		on('ashlar-data-store:mutation-error', ({ detail: d }) => { if (d?.store === 'meridian_orders' && d.action === 'delete' && this._pendingDeletes.size) { this._pendingDeletes.clear(); this._toast('error', 'error'); } });
		on('meridian-orders:delete-rejected', ({ detail }) => {
			if (detail?.ids?.some((id) => this._pendingDeletes.delete(id))) this._toast(detail.reason === 'linked' ? 'blocked' : 'error', detail.reason === 'linked' ? 'warn' : 'error');
		});
		on('meridian-orders:directory-ready', () => this._refreshCustomers());
		on('meridian-orders:editor-ready', (e) => this._initEditor(e.target));
		on('meridian-demo-reset:completed', () => this._refreshCustomers());
		on('ashlar-router:before-navigate', (e) => { if (dom.querySelector('#orders-directory') && e.detail?.to !== '/orders') resetCoordinatorQuery(dom, 'orders'); });

		reissueScopedRequests(dom, '#order-detail, [data-meridian-order-related]');
		if (dom.querySelector(CUSTOMER_FILTER.sel)) this._refreshCustomers();
		const ordersSource = dom.querySelector('#orders-table') && dom.querySelector('#orders');
		if ((ordersSource?.getAttribute('data-ashlar-search') || '').trim()) emitRefresh(ordersSource);
		if (dom.querySelector('#order-editor')) this._initEditor(dom.querySelector('#order-editor'));
	}

	MeridianOrders.prototype._ledgerSettled = function () { return this.dom.querySelector('#meridian-ledger-domain')?.meridianLedgerRollups?.settled; };
	MeridianOrders.prototype._toast = function (kind, type) {
		const root = this.dom.querySelector('#order-dict');
		if (root) dispatch(this.dom.ownerDocument.defaultView, 'ashlar-toast:enqueue', { type, title: message(root, 'order-' + kind + '-title'), message: message(root, 'order-' + kind + '-message') });
	};
	MeridianOrders.prototype._editorRoute = function () {
		const path = window.Ashlar.router?.current?.()?.path || this.dom.ownerDocument.defaultView.location.pathname || '', edit = path.match(EDIT_ROUTE_RE);
		return edit ? { isEdit: true, orderId: decodeURIComponent(edit[1]) } : (NEW_ROUTE_RE.test(path) ? { isEdit: false, orderId: '' } : null);
	};
	MeridianOrders.prototype._onChange = function (target) {
		if (!target) return;
		const clearErr = (el, error) => el && dispatch(el, 'ashlar-validate:clear-custom', { error });
		if (target.id === 'order-created-at' || target.id === 'order-delivery-at') return clearErr(this.dom.querySelector('#order-delivery-at'), 'delivery_before_created');
		if (target.id === 'order-customer-id' || target.id === 'order-status') {
			if (target.id === 'order-customer-id') setSelectValue(target, target.value);
			clearErr(this.dom.querySelector('#order-customer-id'), 'customer_suspended'); clearErr(this.dom.querySelector('#order-status'), 'customer_suspended');
			if (target.id === 'order-status' && target.closest('#order-editor')) this._recomputeSummary(target.closest('#order-editor'));
			return;
		}
		if (target.matches?.('#order-items-repeater select[name$="[product_id]"]')) {
			setSelectValue(target, target.value); clearErr(target, 'product_inactive');
			const row = target.closest('[data-ashlar-repeater-item]');
			if (!this._filling && !this._restoringAutosave && row && (target.value || '') !== (row.getAttribute('data-meridian-last-product-id') || '')) {
				row.setAttribute('data-meridian-last-product-id', target.value || '');
				const product = target.value && getRelations(this.dom)?.records('products').find((p) => p.id === target.value);
				const priceInput = row.querySelector('input[name$="[unit_price]"]');
				if (product && priceInput) priceInput.value = String(product.sale_price);
			}
		}
		const editorEl = target.closest?.('#order-items-repeater')?.closest('#order-editor');
		if (editorEl) this._recomputeSummary(editorEl);
	};
	MeridianOrders.prototype._scopeQuery = function (e) {
		const id = window.Ashlar.router.current()?.params?.id || '', field = e.target.getAttribute('data-meridian-order-related');
		if (e.target.id === 'order-detail') { e.detail.filters = { id: [id] }; return; }
		if (field === 'order_id') { e.detail.filters = { order_id: [id] }; if (e.target.id === 'order-payments' && !e.detail.sort) e.detail.sort = { field: 'payment_date', direction: 'desc' }; }
		else if (field === 'entity_url') { e.detail.filters = { entity_url: ['/orders/' + id] }; e.detail.sort = { field: 'created_at', direction: 'desc' }; }
	};
	MeridianOrders.prototype._refreshCustomers = async function () {
		const ver = ++this._customersVer; await awaitDataReady(this.dom);
		if (ver !== this._customersVer) return;
		const customers = (getRelations(this.dom)?.records('customers') || []).slice().sort((a, b) => String(a.company_name || '').localeCompare(String(b.company_name || '')));
		reconcileHashedFilter(this.dom, CUSTOMER_FILTER, customers, bootCustomers);
	};
	MeridianOrders.prototype._handleQuickStatus = async function (btn) {
		const nextStatus = btn.getAttribute('data-meridian-order-status'), id = window.Ashlar.router.current()?.params?.id || '', rel = getRelations(this.dom);
		if (!nextStatus || !id || btn.disabled) return;
		if (!rel?.isLoaded('orders') || !rel.isLoaded('customers') || !rel.isLoaded('order_items')) return this._toast('error', 'error');
		const order = rel.records('orders').find((o) => o.id === id);
		if (!order) return this._toast('missing', 'error');
		if (!canTransitionOrderForCustomer(rel.records('customers').find((c) => c.id === order.customer_id), nextStatus, order)) return this._toast('suspended', 'warn');
		const items = rel.records('order_items').filter((i) => i.order_id === id);
		if (isApprovalOrderStatus(nextStatus) && !(items.length > 0 && items.every((i) => Number(i.quantity) > 0))) return this._toast('empty-items', 'warn');
		btn.disabled = true;
		try {
			dispatch(this.dom.querySelector('#orders'), 'ashlar-data-coordinator:request-update', { id: order.id, data: { status: nextStatus } });
			await getLayer(this.dom)?.meridianLocalPersistence?.settled; await this._ledgerSettled();
			this._toast(nextStatus === 'Approved' ? 'approved' : 'status-updated', 'success');
		} catch (_) { this._toast('error', 'error'); } finally { if (btn.isConnected) btn.disabled = false; }
	};
	MeridianOrders.prototype._seedNewDefaults = function (form) {
		const today = todayIso();
		if (form.elements.order_number && !form.elements.order_number.value) form.elements.order_number.value = suggestNextOrderNumber(getRelations(this.dom)?.records('orders') || [], Number(today.slice(0, 4)) || 2026);
		if (form.elements.created_at && !form.elements.created_at.value) form.elements.created_at.value = today;
		if (form.elements.expected_delivery_at && !form.elements.expected_delivery_at.value) form.elements.expected_delivery_at.value = addDaysIso(form.elements.created_at?.value || today, 14);
	};
	MeridianOrders.prototype._ensureRepeaterOptions = function (editorEl) {
		const cusSel = editorEl.querySelector('#order-customer-id'); if (cusSel) dispatch(cusSel, 'ashlar-options:request-data', { options: 'customers' });
		for (const sel of editorEl.querySelectorAll('#order-items-repeater select[name$="[product_id]"]')) dispatch(sel, 'ashlar-options:request-data', { options: 'products' });
	};
	MeridianOrders.prototype._readDraftRows = function (form) {
		return Array.from(form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]'), (row) => {
			const productSelect = row.querySelector('select[name$="[product_id]"]');
			return {
				row, productSelect, id: row.querySelector('[data-meridian-item-id]')?.value || '',
				product_id: productSelect?.value || productSelect?.getAttribute('data-ashlar-value') || '',
				quantity: row.querySelector('input[name$="[quantity]"]')?.value ?? '',
				unit_price: row.querySelector('input[name$="[unit_price]"]')?.value ?? '',
				discount_pct: row.querySelector('input[name$="[discount_pct]"]')?.value ?? ''
			};
		});
	};
	MeridianOrders.prototype._recomputeSummary = function (editorEl) {
		const form = editorEl.querySelector('#order-form'), summaryEl = editorEl.querySelector('#order-form-summary'); if (!form || !summaryEl) return;
		const draftItems = this._readDraftRows(form).map((r) => {
			const line_total = computeLineTotal(r.quantity, r.unit_price, r.discount_pct), totalEl = r.row.querySelector('[data-meridian-line-total]');
			if (totalEl) { const fixed = line_total.toFixed(2); totalEl.setAttribute('value', fixed); totalEl.setAttribute('data-ashlar-value', fixed); if (!totalEl.ashlarNumber) totalEl.textContent = fixed; }
			return { line_total };
		});
		fill(summaryEl, computeOrderFinancials({ status: form.elements.status?.value || 'Draft' }, draftItems, this._editingPayments || []));
	};
	MeridianOrders.prototype._initEditor = async function (editorEl) {
		const ver = ++this._editorVer; this._restoringAutosave = false;
		await awaitDataReady(this.dom); await this._ledgerSettled();
		const route = ver === this._editorVer && editorEl?.isConnected && this._editorRoute(), form = route && editorEl.querySelector('#order-form');
		if (!form) return;
		if (!route.isEdit) {
			this._editingOrder = null; this._editingItems = []; this._editingPayments = [];
			fill(editorEl, { is_new: true, is_edit: false, is_ready: true, is_missing: false, order_number: '', back_href: '/orders' });
			this._seedNewDefaults(form);
			if (pendingAutosave && NEW_ROUTE_RE.test(pendingAutosave.path)) {
				const data = { ...pendingAutosave.data }; pendingAutosave = null; delete data.id; delete data._method;
				let snap = null; try { snap = JSON.stringify(data); } catch (_) {}
				this._restoringAutosave = this._filling = true;
				try { expandRepeaterRows(form, data); populateForm?.(form, data); syncRestoredSelects(form, data, snap); } finally { this._restoringAutosave = this._filling = false; }
			}
			this._ensureRepeaterOptions(editorEl); return this._recomputeSummary(editorEl);
		}
		pendingAutosave = null;
		try {
			const order = await (await getStore(this.dom, 'meridian_orders'))?.getById(route.orderId);
			if (ver !== this._editorVer || !editorEl.isConnected) return;
			if (!order) {
				this._editingOrder = null; this._editingItems = []; this._editingPayments = [];
				fill(editorEl, { is_new: false, is_edit: true, is_ready: false, is_missing: true, order_number: route.orderId, back_href: '/orders' });
				return this._toast('missing', 'error');
			}
			const [itemsStore, paymentsStore] = await Promise.all([getStore(this.dom, 'meridian_order_items'), getStore(this.dom, 'meridian_payments')]);
			const [itemsRes, paymentsRes] = await Promise.all([itemsStore?.getAll({ filters: { order_id: [order.id] } }) || { data: [] }, paymentsStore?.getAll({ filters: { order_id: [order.id] } }) || { data: [] }]);
			if (ver !== this._editorVer || !editorEl.isConnected) return;
			const items = (itemsRes.data || []).slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
			this._editingOrder = order; this._editingItems = items; this._editingPayments = paymentsRes.data || [];
			fill(editorEl, { is_new: false, is_edit: true, is_ready: true, is_missing: false, order_number: order.order_number, back_href: '/orders/' + order.id });
			this._filling = true;
			try {
				if (form.elements.customer_id && order.customer_id) setSelectValue(form.elements.customer_id, String(order.customer_id));
				ashlarFill(form, { ...order, order_items: items });
				// Stamp legacy product markers and historical unit_price synchronously before async options hydration.
				const rowEls = form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]');
				for (let i = 0; i < rowEls.length && i < items.length; i++) {
					const row = rowEls[i], item = items[i], idIn = row.querySelector('[data-meridian-item-id]');
					if (idIn) idIn.value = String(item.id);
					if (item.product_id) {
						row.setAttribute('data-meridian-saved-product-id', String(item.product_id)); row.setAttribute('data-meridian-last-product-id', String(item.product_id));
						const pSel = row.querySelector('select[name$="[product_id]"]'); if (pSel) setSelectValue(pSel, String(item.product_id));
					}
					for (const f of ['quantity', 'unit_price', 'discount_pct']) { const inp = row.querySelector(`input[name$="[${f}]"]`); if (inp && item[f] != null) inp.value = String(item[f]); }
				}
				this._ensureRepeaterOptions(editorEl);
			} finally { this._filling = false; }
			this._recomputeSummary(editorEl);
		} catch (_) { if (ver === this._editorVer && editorEl.isConnected) this._toast('error', 'error'); }
	};
	MeridianOrders.prototype._validateForm = function (form) {
		this._validationToast = null; const rel = getRelations(this.dom);
		if (!rel?.isLoaded('orders') || !rel.isLoaded('customers') || !rel.isLoaded('products')) return { ok: false, toast: (this._validationToast = ['error', 'error']) };
		const clear = (el, error) => el && dispatch(el, 'ashlar-validate:clear-custom', { error });
		const set = (el, error) => el && dispatch(el, 'ashlar-validate:set-custom', { error });
		let ok = true, toast = null;
		const numEl = form.elements.order_number, order_number = (numEl?.value || '').trim();
		if (numEl) { numEl.value = order_number; clear(numEl, 'order_number_taken'); if (hasDuplicateOrderNumber(rel.records('orders'), order_number, this._editingOrder?.id || '')) { set(numEl, 'order_number_taken'); ok = false; } }
		if (!order_number) ok = false;
		const created_at = form.elements.created_at?.value || '', delEl = form.elements.expected_delivery_at, expected_delivery_at = delEl?.value || '';
		if (delEl) { clear(delEl, 'delivery_before_created'); if (created_at && expected_delivery_at && expected_delivery_at < created_at) { set(delEl, 'delivery_before_created'); ok = false; } }
		const customer_id = form.elements.customer_id?.value || '', stEl = form.elements.status, status = stEl?.value || 'Draft';
		const customer = rel.records('customers').find((c) => c.id === customer_id) || null;
		if (stEl) { clear(stEl, 'customer_suspended'); if (!canTransitionOrderForCustomer(customer, status, this._editingOrder)) { set(stEl, 'customer_suspended'); ok = false; toast = ['suspended', 'warn']; } }
		const draftRows = this._readDraftRows(form);
		const validation = validateOrderItemsDraft(draftRows, new Map(rel.records('products').map((p) => [p.id, p])), new Map((this._editingItems || []).map((i) => [i.id, i])));
		for (const row of draftRows) clear(row.productSelect, 'product_inactive');
		for (const idx of validation.inactiveRows) { set(draftRows[idx]?.productSelect, 'product_inactive'); toast ||= ['inactive-product', 'warn']; }
		if (validation.emptyItems) toast ||= ['empty-items', 'warn'];
		if (!validation.ok) ok = false;
		this._validationToast = toast;
		return { ok, toast, orderFields: { order_number, customer_id, created_at, expected_delivery_at, status, notes: form.elements.notes?.value || '' }, normalizedItems: validation.normalizedItems };
	};
	MeridianOrders.prototype._waitForCreatedOrder = function () {
		const layer = getLayer(this.dom), signal = this._ac.signal;
		return new Promise((resolve, reject) => {
			if (!layer || signal.aborted) return reject(new Error(signal.aborted ? 'Destroyed' : 'Data layer unavailable'));
			const ac = new AbortController();
			signal.addEventListener('abort', () => { ac.abort(); reject(new Error('Destroyed')); }, { once: true, signal: ac.signal });
			layer.addEventListener('ashlar-data-store:updated', ({ detail: d }) => {
				if (d?.store === 'meridian_orders' && isTempId(d.previous?.id) && d.record?.id && !isTempId(d.record.id)) { ac.abort(); resolve(d.record); }
			}, { signal: ac.signal });
			layer.addEventListener('ashlar-data-store:mutation-error', ({ detail: d }) => {
				if (d?.store === 'meridian_orders' && (d.action === 'create' || d.action === 'update')) { ac.abort(); reject(d.error || new Error('Order mutation failed')); }
			}, { signal: ac.signal });
		});
	};
	MeridianOrders.prototype._handleSubmit = async function (form) {
		if (this._saving) return;
		const check = this._validateForm(form);
		if (!check.ok) { preserveNewDraft(form, this._editorRoute()?.isEdit ?? true); const [k, t] = check.toast || ['error', 'error']; return this._toast(k, t); }
		const btn = form.querySelector('button[type="submit"]'); this._saving = true;
		if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
		try {
			const orderData = { ...check.orderFields, ...computeOrderFinancials({ status: check.orderFields.status }, check.normalizedItems, this._editingPayments || []) };
			const ordersCoord = this.dom.querySelector('#orders'), itemsCoord = this.dom.querySelector('#order_items-coordinator');
			let targetOrderId;
			if (!this._editingOrder) {
				const created = this._waitForCreatedOrder();
				dispatch(ordersCoord, 'ashlar-data-coordinator:request-create', { data: orderData });
				targetOrderId = (await created).id;
				for (const item of check.normalizedItems) { const { id: _id, ...fields } = item; dispatch(itemsCoord, 'ashlar-data-coordinator:request-create', { data: { order_id: targetOrderId, ...fields } }); }
			} else {
				targetOrderId = this._editingOrder.id;
				const { toCreate, toUpdate, toDeleteIds } = diffOrderItems(this._editingItems, check.normalizedItems, targetOrderId);
				if (toDeleteIds.length && itemsCoord) dispatch(itemsCoord, 'ashlar-data-coordinator:request-bulk-delete', { ids: toDeleteIds });
				for (const patch of toUpdate) dispatch(itemsCoord, 'ashlar-data-coordinator:request-update', patch);
				for (const data of toCreate) dispatch(itemsCoord, 'ashlar-data-coordinator:request-create', { data });
				dispatch(ordersCoord, 'ashlar-data-coordinator:request-update', { id: targetOrderId, data: orderData });
			}
			await getLayer(this.dom)?.meridianLocalPersistence?.settled; await this._ledgerSettled();
			removeDraft(form); this._toast(this._editingOrder ? 'updated' : 'created', 'success'); this._saving = false;
			window.Ashlar.router.navigate('/orders/' + targetOrderId);
		} catch (_) {
			this._saving = false; if (btn?.isConnected) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
			this._toast('error', 'error');
		}
	};
	MeridianOrders.prototype.destroy = function () { this._customersVer++; this._editorVer++; this._ac.abort(); delete this.dom.meridianOrders; };

	function MeridianOrderEditor(dom) { this.dom = dom; defineAttrs(this, dom, attrSpec(EDITOR_ATTRIBUTES)); dispatch(dom, 'meridian-orders:editor-ready', {}); }
	MeridianOrderEditor.prototype.destroy = function () { delete this.dom.meridianOrderEditor; };

	registerComponent('data-meridian-orders', 'meridianOrders', MeridianOrders, 'meridian-orders', { attributes: MAIN_ATTRIBUTES });
	registerFilterSeed('data-meridian-orders-directory', 'meridianOrdersDirectory', CUSTOMER_FILTER, 'meridian-orders:directory-ready');
	registerComponent('data-meridian-order-editor', 'meridianOrderEditor', MeridianOrderEditor, 'meridian-order-editor', { attributes: EDITOR_ATTRIBUTES });
})();
