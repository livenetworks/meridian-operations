/**
 * Meridian Operations — Products & Categories UI Coordinator (`data-meridian-products`)
 * §9.5: 1) Route scoping, dual modal fill, SKU/category uniqueness checks, hashed category
 * filter hydration, invalid-submit draft preservation, and toasts for `/products` & `/products/:id`.
 * 2) Native Ashlar owns table, list, tabs, modal, form, validate, autosave, options, confirm & store writes.
 * 3) Listens on `this.dom` (+ `defaultView` `hashchange`) for query, modal, autosave, validate, submit, row-action, store, and nav events.
 * 4) Dispatches CQS `request-delete`, `validate:set/clear-custom`, `modal:request-close`, `toast:enqueue`, and calls `ashlarFill`/`fill`.
 * 5) Reads strictly from `meridianRelations`; zero `document.*`, `createElement`/`innerHTML`, or UI text in JS.
 */
import { message } from '../models/messages.js';
import { hasDuplicateSku, hasDuplicateCategoryName, hasDuplicateCategoryCode } from '../models/catalog-model.js';
import {
	isTempId, getRelations, getStore, awaitDataReady, clearSelects, preserveNewDraft,
	captureBootFilter, reconcileHashedFilter, registerFilterSeed,
	bindModalLifecycle, closeCommittedModal, resetCoordinatorQuery, reissueScopedRequests
} from './_ui-helpers.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, dispatch, ashlarFill, hashGet } = window.Ashlar;
	const MODALS = {
		'product-modal': { formId: 'product-form', store: 'meridian_products', scope: 'products', prefix: 'product' },
		'category-modal': { formId: 'category-form', store: 'meridian_product_categories', scope: 'product_categories', prefix: 'category' }
	};
	const BY_SCOPE = Object.fromEntries(Object.entries(MODALS).map(([id, cfg]) => [cfg.scope, { ...cfg, modalId: id }]));
	const BY_STORE = Object.fromEntries(Object.values(BY_SCOPE).map((cfg) => [cfg.store, cfg]));
	const INPUT_ERRORS = { 'product-sku': 'sku_taken', 'category-name': 'name_taken', 'category-code': 'code_taken' };
	const MAIN_ATTRIBUTES = { 'data-meridian-products': { type: 'marker', description: 'Coordinates Products and Categories routes, modals, uniqueness checks and toasts' } };
	const CATEGORY_FILTER = { sel: '#product-category-filter', hashKey: 'products-category', fk: 'category_id', valKey: 'id', labelKey: 'name', tpl: 'product-category-option' };
	const bootCategories = captureBootFilter((p) => p === '/products', CATEGORY_FILTER.hashKey);

	function MeridianProducts(dom) {
		this.dom = dom; defineAttrs(this, dom, attrSpec(MAIN_ATTRIBUTES));
		this._categoriesVer = 0; this._modalVer = Object.create(null); this._saving = Object.create(null);
		this._pendingDeletes = { products: new Set(), product_categories: new Set() }; this._ac = new AbortController();
		const { signal } = this._ac, on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });
		const modalFor = bindModalLifecycle(dom, signal, MODALS, (modal) => this._populateModal(modal));

		for (const ev of ['ashlar-list:request-data', 'ashlar-table:request-data']) on(ev, (e) => this._scopeQuery(e), true);
		on('ashlar-validate:request-validate', (e) => this._validateUniqueness(e.target), true);
		on('input', (e) => { if (INPUT_ERRORS[e.target?.id]) dispatch(e.target, 'ashlar-validate:clear-custom', { error: INPUT_ERRORS[e.target.id] }); });
		on('submit', (e) => {
			const modalId = modalFor(e.target), rel = getRelations(dom);
			if (modalId && (!rel?.isLoaded('products') || !rel.isLoaded('product_categories'))) { e.preventDefault(); this._toast(MODALS[modalId].prefix, 'error', 'error'); }
		}, true);
		on('submit', (e) => {
			const modalId = modalFor(e.target); if (!modalId) return;
			if (e.defaultPrevented) return preserveNewDraft(e.target, Boolean(hashGet(modalId) || e.target.elements.id.value));
			const scope = MODALS[modalId].scope;
			if (this._saving[scope]) return e.preventDefault();
			this._saving[scope] = true;
		});
		on('ashlar-table:row-action', (e) => {
			const scope = e.detail?.action === 'delete' && e.detail.id && (e.target.id === 'products-table' ? 'products' : (e.target.id === 'categories-table' ? 'product_categories' : null));
			if (!scope || this._pendingDeletes[scope].has(e.detail.id)) return;
			this._pendingDeletes[scope].add(e.detail.id);
			dispatch(dom.querySelector('#' + scope), 'ashlar-data-coordinator:request-delete', { id: e.detail.id });
		});
		on('ashlar-data-store:updated', ({ detail: d }) => {
			const cfg = d && BY_STORE[d.store];
			if (!cfg || isTempId(d.record?.id)) return;
			if (this._saving[cfg.scope]) {
				this._saving[cfg.scope] = false;
				closeCommittedModal(dom, cfg.modalId, cfg.formId);
				this._toast(cfg.prefix, isTempId(d.previous?.id) ? 'created' : 'updated', 'success');
			}
			if (cfg.scope === 'product_categories') this._refreshCategories();
		});
		on('ashlar-data-store:deleted', ({ detail: d }) => {
			const cfg = d && BY_STORE[d.store]; if (!cfg) return;
			if (this._pendingDeletes[cfg.scope].delete(d.id)) this._toast(cfg.prefix, 'deleted', 'success');
			if (cfg.scope === 'product_categories') this._refreshCategories();
		});
		on('ashlar-data-store:mutation-error', ({ detail: d }) => {
			const cfg = d && BY_STORE[d.store]; if (!cfg) return;
			if (this._saving[cfg.scope]) { this._saving[cfg.scope] = false; this._toast(cfg.prefix, 'error', 'error'); }
			else if (d.action === 'delete' && this._pendingDeletes[cfg.scope].size) { this._pendingDeletes[cfg.scope].clear(); this._toast(cfg.prefix, 'error', 'error'); }
		});
		for (const [ev, scope] of [['meridian-products:delete-rejected', 'products'], ['meridian-product-categories:delete-rejected', 'product_categories']]) {
			on(ev, ({ detail }) => {
				if (detail?.ids?.some((id) => this._pendingDeletes[scope].delete(id))) this._toast(BY_SCOPE[scope].prefix, detail.reason === 'linked' ? 'blocked' : 'error', detail.reason === 'linked' ? 'warn' : 'error');
			});
		}
		on('meridian-products:directory-ready', () => this._refreshCategories());
		on('meridian-demo-reset:completed', () => this._refreshCategories());
		on('ashlar-router:before-navigate', (e) => { if (dom.querySelector('#products-directory') && e.detail?.to !== '/products') resetCoordinatorQuery(dom, 'products', 'product_categories'); });

		for (const modal of dom.querySelectorAll('#product-modal[open], #category-modal[open]')) this._populateModal(modal);
		reissueScopedRequests(dom, '#product-detail, [data-meridian-product-related]');
		if (dom.querySelector(CATEGORY_FILTER.sel)) this._refreshCategories();
	}

	MeridianProducts.prototype._toast = function (prefix, kind, type) {
		const root = this.dom.querySelector('#product-dict');
		if (root) dispatch(this.dom.ownerDocument.defaultView, 'ashlar-toast:enqueue', { type, title: message(root, prefix + '-' + kind + '-title'), message: message(root, prefix + '-' + kind + '-message') });
	};
	MeridianProducts.prototype._validateUniqueness = function (form) {
		const formId = form?.getAttribute?.('id'), rel = getRelations(this.dom);
		if (!rel || !Object.values(MODALS).some((c) => c.formId === formId)) return;
		const excludeId = form.elements.id?.value || '';
		const checkDup = (el, error, isDup) => {
			if (!el) return;
			el.value = el.value.trim();
			dispatch(el, 'ashlar-validate:clear-custom', { error });
			if (isDup(el.value)) dispatch(el, 'ashlar-validate:set-custom', { error });
		};
		if (formId === 'product-form') {
			if (form.elements.name) form.elements.name.value = form.elements.name.value.trim();
			checkDup(form.elements.sku, 'sku_taken', (v) => hasDuplicateSku(rel.records('products'), v, excludeId));
		} else {
			checkDup(form.elements.name, 'name_taken', (v) => hasDuplicateCategoryName(rel.records('product_categories'), v, excludeId));
			checkDup(form.elements.code, 'code_taken', (v) => hasDuplicateCategoryCode(rel.records('product_categories'), v, excludeId));
		}
	};
	MeridianProducts.prototype._scopeQuery = function (e) {
		const id = window.Ashlar.router.current()?.params?.id || '', field = e.target.getAttribute('data-meridian-product-related');
		if (e.target.id === 'product-detail') { e.detail.filters = { id: [id] }; return; }
		if (!field) return;
		e.detail.filters = field === 'entity_id' ? { [field]: [id], entity_type: ['products'] } : { [field]: [id] };
		if (field === 'entity_id') e.detail.sort = { field: 'created_at', direction: 'desc' };
	};
	MeridianProducts.prototype._populateModal = async function (modal) {
		const cfg = MODALS[modal.id], form = cfg && modal.querySelector('#' + cfg.formId); if (!form) return;
		const id = hashGet(modal.id) || ''; modal.setAttribute('data-ashlar-modal-mode', id ? 'edit' : 'new');
		if (!id) { if (form.elements.id.value) { clearSelects(form); ashlarFill(form, null); } return; }
		const ver = (this._modalVer[modal.id] = (this._modalVer[modal.id] || 0) + 1);
		try {
			const record = await (await getStore(this.dom, cfg.store))?.getById(id);
			if (ver !== this._modalVer[modal.id] || !modal.isConnected || !modal.open || hashGet(modal.id) !== id) return;
			if (!record) { this._toast(cfg.prefix, 'missing', 'error'); return dispatch(modal, 'ashlar-modal:request-close', {}); }
			clearSelects(form); ashlarFill(form, record);
		} catch (_) { if (modal.isConnected && modal.open) { this._toast(cfg.prefix, 'error', 'error'); dispatch(modal, 'ashlar-modal:request-close', {}); } }
	};
	MeridianProducts.prototype._refreshCategories = async function () {
		const ver = ++this._categoriesVer; await awaitDataReady(this.dom);
		if (ver !== this._categoriesVer) return;
		const categories = (getRelations(this.dom)?.records('product_categories') || []).slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
		reconcileHashedFilter(this.dom, CATEGORY_FILTER, categories, bootCategories);
	};
	MeridianProducts.prototype.destroy = function () { this._categoriesVer++; for (const id of Object.keys(MODALS)) this._modalVer[id] = (this._modalVer[id] || 0) + 1; this._ac.abort(); delete this.dom.meridianProducts; };

	registerComponent('data-meridian-products', 'meridianProducts', MeridianProducts, 'meridian-products', { attributes: MAIN_ATTRIBUTES });
	registerFilterSeed('data-meridian-products-directory', 'meridianProductsDirectory', CATEGORY_FILTER, 'meridian-products:directory-ready');
})();
