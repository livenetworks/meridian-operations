/**
 * Meridian Operations — Customers UI Coordinator (`data-meridian-customers`)
 * §9.5: 1) Bridges route/modal/country/toast wiring for Customers. 2) Native Ashlar
 * owns tables, list, tabs, modal, form, validate, autosave, confirm and store writes.
 * 3) Listens on `this.dom` (+ `defaultView` `hashchange`) for request-data, modal:open,
 * autosave, submit, row-action, rendered, store receipts, delete-rejected, reset and
 * before-navigate. 4) Dispatches CQS events, calls `ashlarFill`/`fill`/`renderList`.
 * 5) Zero `document.*`, zero `createElement`, zero UI text in JS, no persistence/rollups.
 */
import { message } from '../models/messages.js';
import {
	isTempId, todayIso, getRelations, getStore, awaitDataReady, renderContacts,
	captureBootFilter, reconcileHashedFilter, registerFilterSeed,
	bindModalLifecycle, closeCommittedModal, resetCoordinatorQuery, reissueScopedRequests
} from './_ui-helpers.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, dispatch, fill, ashlarFill, renderList, hashGet } = window.Ashlar;
	const ATTRIBUTES = { 'data-meridian-customers': { type: 'marker', description: 'Coordinates Customers routes, modal fill, country filter and toasts' } };
	const MODALS = { 'customer-modal': { formId: 'customer-form' } };
	const COUNTRY_FILTER = { sel: '#customer-country-filter', hashKey: 'customers-country', fk: 'country', valKey: 'country', labelKey: 'country', tpl: 'customer-country-option' };
	const bootCountries = captureBootFilter((p) => p === '/customers', COUNTRY_FILTER.hashKey);

	function MeridianCustomers(dom) {
		this.dom = dom; defineAttrs(this, dom, attrSpec(ATTRIBUTES));
		this._countriesVer = this._modalVer = 0; this._saving = false;
		this._pendingDeletes = new Set(); this._ac = new AbortController();
		const { signal } = this._ac, on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });
		const modalFor = bindModalLifecycle(dom, signal, MODALS, (modal) => this._populateModal(modal));

		for (const ev of ['ashlar-list:request-data', 'ashlar-table:request-data']) on(ev, (e) => this._scopeQuery(e), true);
		on('submit', (e) => {
			if (!modalFor(e.target) || e.defaultPrevented) return;
			if (this._saving) return e.preventDefault();
			this._saving = true;
		});
		on('ashlar-table:row-action', (e) => {
			const id = e.target.id === 'customers-table' && e.detail?.action === 'delete' && e.detail.id;
			if (!id || this._pendingDeletes.has(id)) return;
			this._pendingDeletes.add(id);
			dispatch(dom.querySelector('#customers'), 'ashlar-data-coordinator:request-delete', { id });
		});
		on('ashlar-table:rendered', (e) => { if (e.target.id === 'customers-table') renderContacts(e.target, 'customer-contact'); });
		on('ashlar-list:rendered', (e) => { if (e.target.id === 'customer-detail') renderContacts(e.target, 'customer-contact'); });
		on('ashlar-data-store:updated', ({ detail: d }) => {
			if (d?.store !== 'meridian_customers' || isTempId(d.record?.id)) return;
			if (this._saving) {
				this._saving = false;
				closeCommittedModal(dom, 'customer-modal', 'customer-form');
				this._toast(isTempId(d.previous?.id) ? 'created' : 'updated', 'success');
			}
			if (!d.previous || d.record.country !== d.previous.country || d.previous.id !== d.record.id) this._refreshCountries();
		});
		on('ashlar-data-store:deleted', ({ detail: d }) => {
			if (d?.store !== 'meridian_customers') return;
			if (this._pendingDeletes.delete(d.id)) this._toast('deleted', 'success');
			this._refreshCountries();
		});
		on('ashlar-data-store:mutation-error', ({ detail: d }) => {
			if (d?.store !== 'meridian_customers') return;
			if (this._saving) { this._saving = false; this._toast('error', 'error'); }
			else if (d.action === 'delete' && this._pendingDeletes.size) { this._pendingDeletes.clear(); this._toast('error', 'error'); }
		});
		on('meridian-customers:delete-rejected', ({ detail }) => {
			if (!detail?.ids?.some((id) => this._pendingDeletes.delete(id))) return;
			this._toast(detail.reason === 'linked' ? 'blocked' : 'error', detail.reason === 'linked' ? 'warn' : 'error');
		});
		on('meridian-customers:directory-ready', () => this._refreshCountries());
		on('meridian-demo-reset:completed', () => this._refreshCountries());
		on('ashlar-router:before-navigate', (e) => { if (dom.querySelector('#customers-table') && e.detail?.to !== '/customers') resetCoordinatorQuery(dom, 'customers'); });

		reissueScopedRequests(dom, '#customer-detail, [data-meridian-customer-related]');
		if (dom.querySelector('#customer-country-filter')) this._refreshCountries();
	}

	MeridianCustomers.prototype._toast = function (kind, type) {
		const root = this.dom.querySelector('#customer-dict');
		if (root) dispatch(this.dom.ownerDocument.defaultView, 'ashlar-toast:enqueue', { type, title: message(root, 'customer-' + kind + '-title'), message: message(root, 'customer-' + kind + '-message') });
	};
	MeridianCustomers.prototype._scopeQuery = function (e) {
		const id = window.Ashlar.router.current()?.params?.id || '', field = e.target.getAttribute('data-meridian-customer-related');
		if (e.target.id === 'customer-detail') { e.detail.filters = { id: [id] }; return; }
		if (!field) return;
		e.detail.filters = field === 'entity_id' ? { [field]: [id], entity_type: ['customers'] } : { [field]: [id] };
		if (field === 'entity_id') e.detail.sort = { field: 'created_at', direction: 'desc' };
	};
	MeridianCustomers.prototype._populateModal = async function (modal) {
		const form = modal.querySelector('#customer-form'); if (!form) return;
		const id = hashGet(modal.id) || ''; modal.setAttribute('data-ashlar-modal-mode', id ? 'edit' : 'new');
		this._refreshCountries();
		if (!id) {
			if (form.elements.id.value) ashlarFill(form, null);
			if (!form.elements.registered_at.value) form.elements.registered_at.value = todayIso();
			return;
		}
		const ver = ++this._modalVer;
		try {
			const record = await (await getStore(this.dom, 'meridian_customers'))?.getById(id);
			if (ver !== this._modalVer || !modal.isConnected || !modal.open || hashGet(modal.id) !== id) return;
			if (!record) { this._toast('missing', 'error'); return dispatch(modal, 'ashlar-modal:request-close', {}); }
			ashlarFill(form, record);
		} catch (_) { if (modal.isConnected && modal.open) { this._toast('error', 'error'); dispatch(modal, 'ashlar-modal:request-close', {}); } }
	};
	MeridianCustomers.prototype._refreshCountries = async function () {
		const filter = this.dom.querySelector(COUNTRY_FILTER.sel), suggestions = this.dom.querySelector('#customer-country-options');
		if (!filter && !suggestions) return;
		const ver = ++this._countriesVer; await awaitDataReady(this.dom);
		if (ver !== this._countriesVer) return;
		const countries = [...new Set((getRelations(this.dom)?.records('customers') || []).map((r) => r.country).filter(Boolean))].sort();
		const items = countries.map((country) => ({ country }));
		if (filter?.isConnected) reconcileHashedFilter(this.dom, COUNTRY_FILTER, items, bootCountries);
		if (suggestions?.isConnected) renderList(suggestions, items, 'customer-country-suggestion', (i) => i.country, fill);
	};
	MeridianCustomers.prototype.destroy = function () { this._countriesVer++; this._modalVer++; this._ac.abort(); delete this.dom.meridianCustomers; };

	registerComponent('data-meridian-customers', 'meridianCustomers', MeridianCustomers, 'meridian-customers', { attributes: ATTRIBUTES });
	registerFilterSeed('data-meridian-customers-directory', 'meridianCustomersDirectory', COUNTRY_FILTER, 'meridian-customers:directory-ready');
})();
