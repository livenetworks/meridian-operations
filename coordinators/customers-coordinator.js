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

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, dispatch, fill, ashlarFill, renderList, hashGet, hashFilterDecode } = window.Ashlar;

	function syncCountries(root, filter, countries, selected) {
		const tpl = root.querySelector('template[data-ashlar-template="customer-country-option"]');
		if (!tpl || !filter) return;
		const existing = new Map(Array.from(filter.querySelectorAll('[data-ashlar-filter-value]'), el => [el.value, el]));
		for (const [country, el] of existing) if (!countries.includes(country)) el.closest('li').remove();
		for (const country of countries) {
			if (existing.has(country)) continue;
			const node = tpl.content.cloneNode(true);
			fill(node, { country });
			const input = node.querySelector('input');
			if (input) input.checked = selected.includes(country);
			filter.append(node);
		}
	}

	function MeridianCustomers(dom) {
		this.dom = dom;
		this._countriesVer = this._modalVer = 0;
		this._saving = false;
		this._pendingDeletes = new Set();
		this._ac = new AbortController();

		const { signal } = this._ac;
		const on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });
		const isForm = e => e.target.matches?.('#customer-form');

		on('ashlar-list:request-data', e => this._scopeQuery(e), true);
		on('ashlar-table:request-data', e => this._scopeQuery(e), true);
		on('ashlar-modal:open', e => { if (e.target.id === 'customer-modal') this._populateModal(e.target); });
		dom.ownerDocument.defaultView.addEventListener('hashchange', () => {
			const modal = dom.querySelector('#customer-modal');
			if (!modal?.open) return;
			const id = hashGet(modal.id);
			if (id === null) dispatch(modal, 'ashlar-modal:request-close', {});
			else if (id !== (modal.querySelector('#customer-form')?.elements.id.value || '')) this._populateModal(modal);
		}, { signal });

		on('ashlar-autosave:before-restore', e => {
			if (!isForm(e)) return;
			if (hashGet('customer-modal') || !e.detail?.data || typeof e.detail.data !== 'object' || Array.isArray(e.detail.data)) {
				return e.preventDefault();
			}
			delete e.detail.data.id;
			delete e.detail.data._method;
		});
		on('ashlar-autosave:saved', e => {
			if (!isForm(e)) return;
			if (!dom.querySelector('#customer-modal')?.open || hashGet('customer-modal') || e.target.elements.id.value) {
				try { localStorage.removeItem(e.target.ashlarAutosave?.key); } catch (_) {}
			}
		});
		on('submit', e => {
			if (!isForm(e) || e.defaultPrevented) return;
			if (this._saving) return e.preventDefault();
			this._saving = true;
		});
		on('ashlar-table:row-action', e => {
			const id = e.target.id === 'customers-table' && e.detail?.action === 'delete' && e.detail.id;
			if (!id || this._pendingDeletes.has(id)) return;
			this._pendingDeletes.add(id);
			dispatch(dom.querySelector('#customers'), 'ashlar-data-coordinator:request-delete', { id });
		});
		on('ashlar-table:rendered', e => { if (e.target.id === 'customers-table') this._contacts(e.target); });
		on('ashlar-list:rendered', e => { if (e.target.id === 'customer-detail') this._contacts(e.target); });

		on('ashlar-data-store:updated', ({ detail: d }) => {
			if (d?.store !== 'meridian_customers' || d.record?.id?.startsWith('_temp_')) return;
			if (this._saving) {
				this._saving = false;
				const modal = dom.querySelector('#customer-modal');
				const form = modal?.querySelector('#customer-form');
				if (form) ashlarFill(form, null);
				if (modal?.open) dispatch(modal, 'ashlar-modal:request-close', {});
				this._toast(d.previous?.id?.startsWith('_temp_') ? 'created' : 'updated', 'success');
			}
			if (!d.previous || d.record?.country !== d.previous.country || d.previous.id !== d.record?.id) this._refreshCountries();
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
			if (!detail?.ids?.some(id => this._pendingDeletes.delete(id))) return;
			this._toast(detail.reason === 'linked' ? 'blocked' : 'error', detail.reason === 'linked' ? 'warn' : 'error');
		});
		on('meridian-customers:directory-ready', () => this._refreshCountries());
		on('meridian-demo-reset:completed', () => this._refreshCountries());
		on('ashlar-router:before-navigate', e => {
			const source = dom.querySelector('#customers-table') && e.detail?.to !== '/customers' && dom.querySelector('#customers');
			if (!source) return;
			source.setAttribute('data-ashlar-search', '');
			for (const k of ['filters', 'sort-field', 'sort-direction']) source.removeAttribute('data-ashlar-data-coordinator-' + k);
		});

		// Re-issue scoped requests if detail/related views mounted before this module finished loading.
		for (const el of dom.querySelectorAll('#customer-detail, [data-meridian-customer-related]')) {
			const kind = el.hasAttribute('data-ashlar-list') ? 'list' : 'table';
			dispatch(el, 'ashlar-' + kind + ':request-data', { [kind]: el.getAttribute('data-ashlar-' + kind), filters: {}, sort: null, search: '' });
		}
	}

	MeridianCustomers.prototype._store = async function () {
		await this.dom.querySelector('#meridian-data-layer').meridianLocalPersistence.ready;
		return this.dom.querySelector('#meridian_customers').ashlarDataStore;
	};

	MeridianCustomers.prototype._toast = function (kind, type) {
		const root = this.dom.querySelector('#customer-dict');
		if (root) dispatch(this.dom.ownerDocument.defaultView, 'ashlar-toast:enqueue', {
			type, title: message(root, 'customer-' + kind + '-title'), message: message(root, 'customer-' + kind + '-message')
		});
	};

	MeridianCustomers.prototype._scopeQuery = function (e) {
		const id = window.Ashlar.router.current()?.params?.id || '';
		if (e.target.id === 'customer-detail') { e.detail.filters = { id: [id] }; return; }
		const field = e.target.getAttribute('data-meridian-customer-related');
		if (!field) return;
		e.detail.filters = field === 'entity_id' ? { [field]: [id], entity_type: ['customers'] } : { [field]: [id] };
		if (field === 'entity_id') e.detail.sort = { field: 'created_at', direction: 'desc' };
	};

	MeridianCustomers.prototype._populateModal = async function (modal) {
		const form = modal.querySelector('#customer-form');
		if (!form) return;
		const id = hashGet(modal.id) || '';
		modal.setAttribute('data-ashlar-modal-mode', id ? 'edit' : 'new');
		this._refreshCountries();
		if (!id) {
			if (form.elements.id.value) ashlarFill(form, null);
			if (!form.elements.registered_at.value) form.elements.registered_at.value = new Date().toISOString().slice(0, 10);
			return;
		}
		const ver = ++this._modalVer;
		try {
			const record = await (await this._store()).getById(id);
			if (ver !== this._modalVer || !modal.isConnected || !modal.open || hashGet(modal.id) !== id) return;
			if (!record) { this._toast('missing', 'error'); return dispatch(modal, 'ashlar-modal:request-close', {}); }
			ashlarFill(form, record);
		} catch (_) {
			if (modal.isConnected && modal.open) { this._toast('error', 'error'); dispatch(modal, 'ashlar-modal:request-close', {}); }
		}
	};

	MeridianCustomers.prototype._contacts = function (root) {
		for (const host of root.querySelectorAll('[data-meridian-contact]')) {
			const { contactText: text, contactHref: href } = host.dataset;
			renderList(host, text && href ? [{ href, text }] : [], 'customer-contact', item => item.href, fill);
		}
	};

	MeridianCustomers.prototype._refreshCountries = async function () {
		const filter = this.dom.querySelector('#customer-country-filter');
		const suggestions = this.dom.querySelector('#customer-country-options');
		if (!filter && !suggestions) return;
		const ver = ++this._countriesVer;
		const { data } = await (await this._store()).getAll({});
		if (ver !== this._countriesVer) return;
		const countries = [...new Set(data.map(r => r.country).filter(Boolean))].sort();
		if (filter?.isConnected) {
			const selected = hashFilterDecode(hashGet('customers-country'))?.values || [];
			syncCountries(this.dom, filter, countries, selected);
			if (selected.length) filter.setAttribute('data-ashlar-filter-values', selected.filter(c => countries.includes(c)).map(encodeURIComponent).join(','));
		}
		if (suggestions?.isConnected) renderList(suggestions, countries.map(country => ({ country })), 'customer-country-suggestion', i => i.country, fill);
	};

	MeridianCustomers.prototype.destroy = function () {
		this._countriesVer++; this._modalVer++; this._ac.abort(); delete this.dom.meridianCustomers;
	};

	function MeridianCustomersDirectory(dom) {
		this.dom = dom;
		const values = hashFilterDecode(hashGet('customers-country'))?.values || [];
		if (values.length) syncCountries(dom, dom.querySelector('#customer-country-filter'), values, values);
		dispatch(dom, 'meridian-customers:directory-ready', {});
	}
	MeridianCustomersDirectory.prototype.destroy = function () { delete this.dom.meridianCustomersDirectory; };

	registerComponent('data-meridian-customers', 'meridianCustomers', MeridianCustomers, 'meridian-customers');
	registerComponent('data-meridian-customers-directory', 'meridianCustomersDirectory', MeridianCustomersDirectory, 'meridian-customers-directory');
})();
