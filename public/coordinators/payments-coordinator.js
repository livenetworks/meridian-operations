/**
 * Meridian Operations — Payments UI Coordinator (`data-meridian-payments`)
 * §9.5: 1) Bridges route scoping, modal fill, accounting guards, quick status, delete navigation,
 * and toasts for `/payments` and `/payments/:id`. 2) Native Ashlar owns search, filters, sorts,
 * table, list, tabs, options, modal, form, validate, autosave, confirm, and store writes;
 * uniqueness/overpayment/cancelled checks and `customer_id` sync need thin event wiring.
 * 3) Listens on `this.dom` (+ `defaultView` `hashchange`) for request-data, modal:open,
 * autosave, reset, input, change, request-validate, submit, row-action, click, store receipts,
 * and before-navigate. 4) Dispatches CQS request-update/delete, validate errors, modal close,
 * toasts, and calls `ashlarFill`. 5) Zero `document.*`, `createElement`/`innerHTML`, JS UI text,
 * direct store writes, or duplicate record cache.
 */
import { message } from '../models/messages.js';
import { hasDuplicatePaymentNumber, suggestNextPaymentNumber, validatePaymentRules } from '../models/ledger-model.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, dispatch, ashlarFill, hashGet } = window.Ashlar;
	const ATTRIBUTES = { 'data-meridian-payments': { type: 'marker', description: 'Coordinates Payments route scoping, modal fill, accounting guards and toasts' } };
	const ATTR_SPEC = attrSpec(ATTRIBUTES);
	const TOAST_KIND = { amount_positive: 'amount', order_cancelled: 'cancelled', overpayment: 'overpayment' };
	const clearSelects = form => form.querySelectorAll('select[data-ashlar-value]').forEach(s => s.removeAttribute('data-ashlar-value'));

	function MeridianPayments(dom) {
		this.dom = dom;
		defineAttrs(this, dom, ATTR_SPEC);
		this._modalVer = 0;
		this._saving = '';
		this._toastKind = '';
		this._pendingDeletes = new Set();
		this._navigateAfterDelete = false;
		this._ac = new AbortController();

		const { signal } = this._ac;
		const win = dom.ownerDocument.defaultView;
		const on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });
		const isForm = el => Boolean(el?.matches?.('#payment-form'));
		const clearErr = (el, error) => el && dispatch(el, 'ashlar-validate:clear-custom', { error });

		on('ashlar-list:request-data', e => this._scopeQuery(e), true);
		on('ashlar-table:request-data', e => this._scopeQuery(e), true);
		on('ashlar-modal:open', e => { if (e.target.id === 'payment-modal') this._populateModal(e.target); });
		win.addEventListener('hashchange', () => {
			const modal = dom.querySelector('#payment-modal');
			if (!modal?.open) return;
			const id = hashGet(modal.id);
			if (id === null) dispatch(modal, 'ashlar-modal:request-close', {});
			else if (id !== (modal.querySelector('#payment-form')?.elements.id.value || '')) this._populateModal(modal);
		}, { signal });

		on('ashlar-autosave:before-restore', e => {
			if (!isForm(e.target)) return;
			if (hashGet('payment-modal') || win.location.search.includes('order_id=') || !e.detail?.data || typeof e.detail.data !== 'object' || Array.isArray(e.detail.data)) return e.preventDefault();
			delete e.detail.data.id; delete e.detail.data._method;
		});
		on('ashlar-autosave:saved', e => {
			if (!isForm(e.target)) return;
			if (!dom.querySelector('#payment-modal')?.open || hashGet('payment-modal') || e.target.elements.id.value) {
				try { localStorage.removeItem(e.target.ashlarAutosave?.key); } catch (_) {}
			}
		});
		on('reset', e => { if (isForm(e.target)) clearSelects(e.target); });
		on('input', e => {
			if (e.target?.id === 'payment-number') clearErr(e.target, 'payment_number_taken');
			else if (e.target?.id === 'payment-amount') { clearErr(e.target, 'amount_positive'); clearErr(e.target, 'overpayment'); }
		});
		on('change', e => {
			if (e.target?.id !== 'payment-order-id' && e.target?.id !== 'payment-status') return;
			clearErr(dom.querySelector('#payment-order-id'), 'order_cancelled');
			clearErr(dom.querySelector('#payment-status'), 'order_cancelled');
			clearErr(dom.querySelector('#payment-amount'), 'overpayment');
		});
		on('ashlar-validate:request-validate', e => { if (isForm(e.target)) this._validate(e.target); }, true);
		on('submit', e => {
			if (!isForm(e.target)) return;
			const rel = this._relations();
			if (!rel?.isLoaded('payments') || !rel.isLoaded('orders')) { e.preventDefault(); this._toast('error', 'error'); }
		}, true);
		on('submit', e => {
			if (!isForm(e.target)) return;
			if (e.defaultPrevented) {
				if (this._toastKind) { this._toast(this._toastKind, 'warn'); this._toastKind = ''; }
				return;
			}
			if (this._saving) return e.preventDefault();
			if (!e.target.elements.id.value && !e.target.elements._method.value) e.target.elements._method.value = 'POST';
			this._saving = 'form';
		});

		on('ashlar-table:row-action', e => {
			const id = e.target.id === 'payments-table' && e.detail?.action === 'delete' && e.detail.id;
			if (!id || this._pendingDeletes.has(id)) return;
			this._pendingDeletes.add(id);
			dispatch(dom.querySelector('#payments'), 'ashlar-data-coordinator:request-delete', { id });
		});
		on('click', e => {
			const statusBtn = e.target.closest?.('[data-meridian-payment-status]');
			if (statusBtn) return this._handleQuickStatus(statusBtn);
			const id = e.target.closest?.('[data-meridian-payment-delete]')?.getAttribute('data-meridian-payment-delete');
			if (!id || this._pendingDeletes.has(id)) return;
			this._pendingDeletes.add(id);
			this._navigateAfterDelete = true;
			dispatch(dom.querySelector('#payments'), 'ashlar-data-coordinator:request-delete', { id });
		});

		on('ashlar-data-store:updated', ({ detail: d }) => {
			if (d?.store !== 'meridian_payments' || d.record?.id?.startsWith('_temp_') || !this._saving) return;
			const mode = this._saving;
			this._saving = '';
			if (mode !== 'form') return this._toast(mode, 'success');
			const modal = dom.querySelector('#payment-modal');
			const form = modal?.querySelector('#payment-form');
			if (form) ashlarFill(form, null);
			if (modal?.open) dispatch(modal, 'ashlar-modal:request-close', {});
			this._toast(d.previous?.id?.startsWith('_temp_') ? 'created' : 'updated', 'success');
		});
		on('ashlar-data-store:deleted', ({ detail: d }) => {
			if (d?.store !== 'meridian_payments' || !this._pendingDeletes.delete(d.id)) return;
			this._toast('deleted', 'success');
			if (this._navigateAfterDelete) { this._navigateAfterDelete = false; window.Ashlar.router?.navigate?.('/payments'); }
		});
		on('ashlar-data-store:mutation-error', ({ detail: d }) => {
			if (d?.store !== 'meridian_payments' || (!this._saving && !this._pendingDeletes.size)) return;
			this._saving = ''; this._pendingDeletes.clear(); this._navigateAfterDelete = false;
			this._toast('error', 'error');
		});
		on('ashlar-router:before-navigate', e => {
			const source = dom.querySelector('#payments-directory') && e.detail?.to !== '/payments' && dom.querySelector('#payments');
			if (!source) return;
			source.setAttribute('data-ashlar-search', '');
			for (const k of ['filters', 'sort-field', 'sort-direction']) source.removeAttribute('data-ashlar-data-coordinator-' + k);
		});

		for (const modal of dom.querySelectorAll('#payment-modal[open]')) this._populateModal(modal);
		for (const el of dom.querySelectorAll('#payment-detail, [data-meridian-payment-related]')) {
			const kind = el.hasAttribute('data-ashlar-list') ? 'list' : 'table';
			dispatch(el, 'ashlar-' + kind + ':request-data', { [kind]: el.getAttribute('data-ashlar-' + kind), filters: {}, sort: null, search: '' });
		}
	}

	MeridianPayments.prototype._layer = function () { return this.dom.querySelector('#meridian-data-layer'); };
	MeridianPayments.prototype._relations = function () { return this._layer()?.meridianRelations || null; };
	MeridianPayments.prototype._store = async function () {
		await this._layer()?.meridianLocalPersistence?.ready;
		return this.dom.querySelector('#meridian_payments')?.ashlarDataStore || null;
	};
	MeridianPayments.prototype._toast = function (kind, type) {
		const root = this.dom.querySelector('#payment-dict');
		if (root) dispatch(this.dom.ownerDocument.defaultView, 'ashlar-toast:enqueue', {
			type, title: message(root, 'payment-' + kind + '-title'), message: message(root, 'payment-' + kind + '-message')
		});
	};

	MeridianPayments.prototype._scopeQuery = function (e) {
		const id = window.Ashlar.router.current()?.params?.id || '';
		if (e.target.id === 'payment-detail') { e.detail.filters = { id: [id] }; return; }
		const field = e.target.getAttribute('data-meridian-payment-related');
		if (field === 'order_id') {
			const attr = e.target.getAttribute('data-meridian-order-id') || '';
			e.detail.filters = { order_id: [this._relations()?.records('payments').find(p => p.id === id)?.order_id || (attr.includes('{{') ? '' : attr)] };
			if (!e.detail.sort) e.detail.sort = { field: 'payment_date', direction: 'desc' };
		} else if (field === 'entity_url') {
			e.detail.filters = { entity_url: ['/payments/' + id] };
			e.detail.sort = { field: 'created_at', direction: 'desc' };
		}
	};

	MeridianPayments.prototype._populateModal = async function (modal) {
		const form = modal.querySelector('#payment-form');
		if (!form) return;
		const id = hashGet(modal.id) || '';
		const ver = ++this._modalVer;
		modal.setAttribute('data-ashlar-modal-mode', id ? 'edit' : 'new');
		if (!id) {
			if (form.elements.id.value) ashlarFill(form, null);
			const layer = this._layer();
			await layer?.meridianLocalPersistence?.ready;
			await layer?.meridianRelations?.settled;
			if (ver !== this._modalVer || !modal.isConnected || !modal.open || hashGet(modal.id)) return;
			const today = new Date().toISOString().slice(0, 10);
			if (!form.elements.payment_number.value) form.elements.payment_number.value = suggestNextPaymentNumber(this._relations()?.records('payments') || [], Number(today.slice(0, 4)) || 2026);
			if (!form.elements.payment_date.value) form.elements.payment_date.value = today;
			const orderId = new URLSearchParams(this.dom.ownerDocument.defaultView.location.search).get('order_id') || '';
			if (orderId && !form.elements.order_id.value) ashlarFill(form, { order_id: orderId });
			return;
		}
		try {
			const record = await (await this._store())?.getById(id);
			if (ver !== this._modalVer || !modal.isConnected || !modal.open || hashGet(modal.id) !== id) return;
			if (!record) { this._toast('missing', 'error'); return dispatch(modal, 'ashlar-modal:request-close', {}); }
			ashlarFill(form, record);
		} catch (_) {
			if (modal.isConnected && modal.open) { this._toast('error', 'error'); dispatch(modal, 'ashlar-modal:request-close', {}); }
		}
	};

	MeridianPayments.prototype._validate = function (form) {
		const rel = this._relations();
		if (!rel) return;
		const { id: idEl, payment_number: numEl, order_id: ordEl, customer_id: cusEl, amount: amtEl, status: stEl } = form.elements;
		const clear = (el, error) => el && dispatch(el, 'ashlar-validate:clear-custom', { error });
		const set = (el, error) => el && dispatch(el, 'ashlar-validate:set-custom', { error });
		this._toastKind = '';
		numEl.value = numEl.value.trim();
		clear(numEl, 'payment_number_taken'); clear(amtEl, 'amount_positive'); clear(amtEl, 'overpayment');
		clear(ordEl, 'order_cancelled'); clear(stEl, 'order_cancelled');
		const order = rel.records('orders').find(o => o.id === (ordEl.value || ordEl.getAttribute('data-ashlar-value') || ''));
		cusEl.value = order?.customer_id || '';
		const payments = rel.records('payments');
		if (hasDuplicatePaymentNumber(payments, numEl.value, idEl.value)) { set(numEl, 'payment_number_taken'); this._toastKind = 'duplicate'; }
		if (!order) return;
		const check = validatePaymentRules({ order, existingPayment: idEl.value ? payments.find(p => p.id === idEl.value) || null : null, orderPayments: payments, amount: amtEl.value, status: stEl.value });
		if (check.ok) return;
		if (check.error === 'order_cancelled') { set(ordEl, 'order_cancelled'); set(stEl, 'order_cancelled'); } else set(amtEl, check.error);
		if (!this._toastKind) this._toastKind = TOAST_KIND[check.error] || 'error';
	};

	MeridianPayments.prototype._handleQuickStatus = function (btn) {
		const nextStatus = btn.getAttribute('data-meridian-payment-status');
		const id = window.Ashlar.router.current()?.params?.id || '';
		const rel = this._relations();
		if (!nextStatus || !id || this._saving) return;
		if (!rel?.isLoaded('payments') || !rel.isLoaded('orders')) return this._toast('error', 'error');
		const payments = rel.records('payments');
		const payment = payments.find(p => p.id === id);
		if (!payment) return this._toast('missing', 'error');
		const check = validatePaymentRules({ order: rel.records('orders').find(o => o.id === payment.order_id), existingPayment: payment, orderPayments: payments, amount: payment.amount, status: nextStatus });
		if (!check.ok) return this._toast(TOAST_KIND[check.error] || 'error', TOAST_KIND[check.error] ? 'warn' : 'error');
		this._saving = nextStatus === 'Completed' ? 'completed' : 'refunded';
		dispatch(this.dom.querySelector('#payments'), 'ashlar-data-coordinator:request-update', { id, data: { status: nextStatus } });
	};

	MeridianPayments.prototype.destroy = function () { this._modalVer++; this._ac.abort(); delete this.dom.meridianPayments; };
	registerComponent('data-meridian-payments', 'meridianPayments', MeridianPayments, 'meridian-payments', { attributes: ATTRIBUTES });
})();
