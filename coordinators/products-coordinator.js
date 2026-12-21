/**
 * Meridian Operations — Products & Categories UI Coordinator (`data-meridian-products`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Problem it solves: Coordinates route scoping, modal population, uniqueness validation
 *    (SKU, category name & code), hashed category filter hydration, autosave draft preservation
 *    on blocked submits, and toast feedback for `/products` and `/products/:id`.
 * 2. Why declarative HTML is not enough: Cross-record uniqueness checks, dual modal edit deep
 *    links, cold-load hashed category checkbox hydration, and blocking writes until relation
 *    indexes finish loading require lightweight event coordination.
 * 3. Events listened to (on `this.dom` + `defaultView` `hashchange`):
 *    `ashlar-list:request-data`, `ashlar-table:request-data`, `ashlar-modal:open`,
 *    `ashlar-autosave:before-restore`, `ashlar-autosave:saved`,
 *    `ashlar-validate:request-validate` (capture), `input`, `change`, `reset`,
 *    `submit` (capture & bubble), `ashlar-table:row-action`, `ashlar-data-store:updated|deleted|mutation-error`,
 *    `meridian-products:delete-rejected`, `meridian-product-categories:delete-rejected`,
 *    `meridian-products:directory-ready`, `meridian-demo-reset:completed`,
 *    and `ashlar-router:before-navigate`.
 * 4. Commands and events dispatched (CQS): `ashlar-data-coordinator:request-delete`,
 *    `ashlar-modal:request-close`, `ashlar-validate:set-custom`, `ashlar-validate:clear-custom`,
 *    `ashlar-toast:enqueue`, `meridian-products:directory-ready`, and `ashlarFill`/`fill`.
 * 5. Strict boundaries: Reads records strictly via `meridianRelations.records()`/`isLoaded()`
 *    (no duplicate cache), lets `data-coordinator` own `ashlar-options:set-data`. Zero
 *    `document.*`, zero `createElement`/`innerHTML`, zero hardcoded UI text in JS.
 */
import { message } from '../models/messages.js';
import {
	hasDuplicateSku,
	hasDuplicateCategoryName,
	hasDuplicateCategoryCode
} from '../models/catalog-model.js';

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
		serializeForm,
		hashGet,
		hashSet,
		hashFilterDecode,
		hashFilterEncode
	} = window.Ashlar;

	const MODALS = {
		'product-modal': { formId: 'product-form', store: 'meridian_products', scope: 'products', prefix: 'product' },
		'category-modal': { formId: 'category-form', store: 'meridian_product_categories', scope: 'product_categories', prefix: 'category' }
	};
	const MODAL_IDS = Object.keys(MODALS);
	const FORM_TO_MODAL = Object.fromEntries(Object.entries(MODALS).map(([modalId, cfg]) => [cfg.formId, modalId]));
	const STORE_TO_SCOPE = {
		meridian_products: 'products',
		meridian_product_categories: 'product_categories'
	};
	const AUTOSAVE_EXCLUDE = '[data-ashlar-autosave-exclude], input[type="password"]';

	const MAIN_ATTRIBUTES = {
		'data-meridian-products': {
			type: 'marker',
			description: 'Coordinates Products and Product Categories routes, modals, uniqueness checks and toasts'
		}
	};
	const DIR_ATTRIBUTES = {
		'data-meridian-products-directory': {
			type: 'marker',
			description: 'Pre-seeds hashed category filter checkboxes before ashlar-filter initializes'
		}
	};
	const MAIN_ATTR_SPEC = attrSpec(MAIN_ATTRIBUTES);
	const DIR_ATTR_SPEC = attrSpec(DIR_ATTRIBUTES);

	// Capture any hashed category filter before AshlarFilter boots and can clear unmatched checkboxes.
	let bootCategoryValues = (typeof window !== 'undefined' && window.location.pathname === '/products')
		? (hashFilterDecode(hashGet('products-category'))?.values || null)
		: null;

	function syncCategories(root, filter, categories, selected) {
		const tpl = root.querySelector('template[data-ashlar-template="product-category-option"]');
		if (!tpl || !filter) return;
		const ids = new Set(categories.map((c) => c.id));
		const existing = new Map(
			Array.from(filter.querySelectorAll('[data-ashlar-filter-value]'), (el) => [el.getAttribute('data-ashlar-filter-value'), el])
		);
		for (const [id, el] of existing) {
			if (!ids.has(id)) el.closest('li')?.remove();
		}
		for (const cat of categories) {
			const existingInput = existing.get(cat.id);
			if (existingInput) {
				const labelSpan = existingInput.closest('li')?.querySelector('[data-ashlar-field="name"]');
				if (labelSpan && labelSpan.textContent !== cat.name) labelSpan.textContent = cat.name;
				existingInput.checked = selected.includes(cat.id);
				continue;
			}
			const node = tpl.content.cloneNode(true);
			fill(node, cat);
			const input = node.querySelector('input');
			if (input) input.checked = selected.includes(cat.id);
			filter.append(node);
		}
	}

	function clearSelectValues(form) {
		for (const sel of form.querySelectorAll('select[data-ashlar-value]')) {
			sel.removeAttribute('data-ashlar-value');
		}
	}

	function MeridianProducts(dom) {
		this.dom = dom;
		defineAttrs(this, dom, MAIN_ATTR_SPEC);
		this._categoriesVer = 0;
		this._modalVer = Object.create(null);
		this._saving = Object.create(null);
		this._pendingDeletes = {
			products: new Set(),
			product_categories: new Set()
		};
		this._ac = new AbortController();

		const { signal } = this._ac;
		const on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });
		const modalIdForForm = (el) => (el && el.getAttribute && FORM_TO_MODAL[el.getAttribute('id')]) || null;

		on('ashlar-list:request-data', (e) => this._scopeQuery(e), true);
		on('ashlar-table:request-data', (e) => this._scopeQuery(e), true);
		on('ashlar-modal:open', (e) => { if (MODALS[e.target.id]) this._populateModal(e.target); });

		dom.ownerDocument.defaultView.addEventListener('hashchange', () => {
			for (const modalId of MODAL_IDS) {
				const modal = dom.querySelector('#' + modalId);
				if (!modal?.open) continue;
				const cfg = MODALS[modalId];
				const id = hashGet(modalId);
				if (id === null) {
					dispatch(modal, 'ashlar-modal:request-close', {});
				} else if (id !== (modal.querySelector('#' + cfg.formId)?.elements.id.value || '')) {
					this._populateModal(modal);
				}
			}
		}, { signal });

		on('ashlar-autosave:before-restore', (e) => {
			const modalId = modalIdForForm(e.target);
			if (!modalId) return;
			if (hashGet(modalId) || !e.detail?.data || typeof e.detail.data !== 'object' || Array.isArray(e.detail.data)) {
				return e.preventDefault();
			}
			delete e.detail.data.id;
			delete e.detail.data._method;
		});

		on('ashlar-autosave:saved', (e) => {
			const modalId = modalIdForForm(e.target);
			if (!modalId) return;
			if (!dom.querySelector('#' + modalId)?.open || hashGet(modalId) || e.target.elements.id.value) {
				try { localStorage.removeItem(e.target.ashlarAutosave?.key); } catch (_) {}
			}
		});

		on('ashlar-validate:request-validate', (e) => this._validateUniqueness(e.target), true);

		on('input', (e) => {
			const id = e.target?.id;
			if (id === 'product-sku') dispatch(e.target, 'ashlar-validate:clear-custom', { error: 'sku_taken' });
			else if (id === 'category-name') dispatch(e.target, 'ashlar-validate:clear-custom', { error: 'name_taken' });
			else if (id === 'category-code') dispatch(e.target, 'ashlar-validate:clear-custom', { error: 'code_taken' });
		});

		on('change', (e) => {
			if (e.target?.id !== 'product-category-id') return;
			if (e.target.value) e.target.setAttribute('data-ashlar-value', e.target.value);
			else e.target.removeAttribute('data-ashlar-value');
		});

		on('reset', (e) => {
			if (e.target?.getAttribute?.('id') === 'product-form') clearSelectValues(e.target);
		});

		on('submit', (e) => {
			const modalId = modalIdForForm(e.target);
			if (!modalId) return;
			const cfg = MODALS[modalId];
			const rel = this._relations();
			if (!rel || !rel.isLoaded('products') || !rel.isLoaded('product_categories')) {
				e.preventDefault();
				this._toast(cfg.prefix, 'error', 'error');
			}
		}, true);

		on('submit', (e) => {
			const modalId = modalIdForForm(e.target);
			if (!modalId) return;
			const form = e.target;
			const cfg = MODALS[modalId];
			if (e.defaultPrevented) {
				// ashlar-autosave clears unconditionally on submit; preserve draft when validation blocks submit in New mode.
				if (!hashGet(modalId) && !form.elements.id.value && form.ashlarAutosave?.key) {
					try {
						const data = serializeForm(form, { exclude: AUTOSAVE_EXCLUDE });
						localStorage.setItem(form.ashlarAutosave.key, JSON.stringify(data));
					} catch (_) {}
				}
				return;
			}
			if (this._saving[cfg.scope]) return e.preventDefault();
			this._saving[cfg.scope] = true;
		});

		on('ashlar-table:row-action', (e) => {
			if (e.detail?.action !== 'delete' || !e.detail.id) return;
			const scope = e.target.id === 'products-table'
				? 'products'
				: (e.target.id === 'categories-table' ? 'product_categories' : null);
			if (!scope || this._pendingDeletes[scope].has(e.detail.id)) return;
			this._pendingDeletes[scope].add(e.detail.id);
			dispatch(dom.querySelector('#' + scope), 'ashlar-data-coordinator:request-delete', { id: e.detail.id });
		});

		on('ashlar-data-store:updated', ({ detail: d }) => {
			const scope = d && STORE_TO_SCOPE[d.store];
			if (!scope || d.record?.id?.startsWith('_temp_')) return;
			if (this._saving[scope]) {
				this._saving[scope] = false;
				const modalId = scope === 'products' ? 'product-modal' : 'category-modal';
				const cfg = MODALS[modalId];
				const modal = dom.querySelector('#' + modalId);
				const form = modal?.querySelector('#' + cfg.formId);
				if (form) {
					clearSelectValues(form);
					ashlarFill(form, null);
				}
				if (modal?.open) dispatch(modal, 'ashlar-modal:request-close', {});
				this._toast(cfg.prefix, d.previous?.id?.startsWith('_temp_') ? 'created' : 'updated', 'success');
			}
			if (scope === 'product_categories') this._refreshCategories();
		});

		on('ashlar-data-store:deleted', ({ detail: d }) => {
			const scope = d && STORE_TO_SCOPE[d.store];
			if (!scope) return;
			const prefix = scope === 'products' ? 'product' : 'category';
			if (this._pendingDeletes[scope].delete(d.id)) this._toast(prefix, 'deleted', 'success');
			if (scope === 'product_categories') this._refreshCategories();
		});

		on('ashlar-data-store:mutation-error', ({ detail: d }) => {
			const scope = d && STORE_TO_SCOPE[d.store];
			if (!scope) return;
			const prefix = scope === 'products' ? 'product' : 'category';
			if (this._saving[scope]) {
				this._saving[scope] = false;
				this._toast(prefix, 'error', 'error');
			} else if (d.action === 'delete' && this._pendingDeletes[scope].size) {
				this._pendingDeletes[scope].clear();
				this._toast(prefix, 'error', 'error');
			}
		});

		on('meridian-products:delete-rejected', ({ detail }) => {
			if (!detail?.ids?.some((id) => this._pendingDeletes.products.delete(id))) return;
			this._toast('product', detail.reason === 'linked' ? 'blocked' : 'error', detail.reason === 'linked' ? 'warn' : 'error');
		});

		on('meridian-product-categories:delete-rejected', ({ detail }) => {
			if (!detail?.ids?.some((id) => this._pendingDeletes.product_categories.delete(id))) return;
			this._toast('category', detail.reason === 'linked' ? 'blocked' : 'error', detail.reason === 'linked' ? 'warn' : 'error');
		});

		on('meridian-products:directory-ready', () => this._refreshCategories());
		on('meridian-demo-reset:completed', () => this._refreshCategories());

		on('ashlar-router:before-navigate', (e) => {
			if (!dom.querySelector('#products-directory') || e.detail?.to === '/products') return;
			for (const scope of ['products', 'product_categories']) {
				const source = dom.querySelector('#' + scope);
				if (!source) continue;
				source.setAttribute('data-ashlar-search', '');
				for (const k of ['filters', 'sort-field', 'sort-direction']) {
					source.removeAttribute('data-ashlar-data-coordinator-' + k);
				}
			}
		});

		// Handle cold-load cases where a deep-linked modal opened before this module evaluated.
		for (const modal of dom.querySelectorAll('#product-modal[open], #category-modal[open]')) {
			this._populateModal(modal);
		}

		// Re-issue scoped requests if detail/related views mounted before this module finished loading.
		for (const el of dom.querySelectorAll('#product-detail, [data-meridian-product-related]')) {
			const kind = el.hasAttribute('data-ashlar-list') ? 'list' : 'table';
			dispatch(el, 'ashlar-' + kind + ':request-data', {
				[kind]: el.getAttribute('data-ashlar-' + kind),
				filters: {},
				sort: null,
				search: ''
			});
		}

		if (dom.querySelector('#product-category-filter')) this._refreshCategories();
	}

	MeridianProducts.prototype._layer = function () {
		return this.dom.querySelector('#meridian-data-layer');
	};

	MeridianProducts.prototype._relations = function () {
		return this._layer()?.meridianRelations || null;
	};

	MeridianProducts.prototype._store = async function (storeId) {
		await this._layer()?.meridianLocalPersistence?.ready;
		return this.dom.querySelector('#' + storeId)?.ashlarDataStore || null;
	};

	MeridianProducts.prototype._toast = function (prefix, kind, type) {
		const root = this.dom.querySelector('#product-dict');
		if (!root) return;
		dispatch(this.dom.ownerDocument.defaultView, 'ashlar-toast:enqueue', {
			type,
			title: message(root, prefix + '-' + kind + '-title'),
			message: message(root, prefix + '-' + kind + '-message')
		});
	};

	MeridianProducts.prototype._validateUniqueness = function (form) {
		const formId = form?.getAttribute?.('id');
		const modalId = formId && FORM_TO_MODAL[formId];
		if (!modalId) return;
		const rel = this._relations();
		if (!rel) return;
		const excludeId = form.elements.id?.value || '';

		if (formId === 'product-form') {
			const nameEl = form.elements.name;
			const skuEl = form.elements.sku;
			if (nameEl) nameEl.value = nameEl.value.trim();
			if (!skuEl) return;
			skuEl.value = skuEl.value.trim();
			dispatch(skuEl, 'ashlar-validate:clear-custom', { error: 'sku_taken' });
			if (hasDuplicateSku(rel.records('products'), skuEl.value, excludeId)) {
				dispatch(skuEl, 'ashlar-validate:set-custom', { error: 'sku_taken' });
			}
			return;
		}

		if (formId === 'category-form') {
			const nameEl = form.elements.name;
			const codeEl = form.elements.code;
			if (nameEl) {
				nameEl.value = nameEl.value.trim();
				dispatch(nameEl, 'ashlar-validate:clear-custom', { error: 'name_taken' });
				if (hasDuplicateCategoryName(rel.records('product_categories'), nameEl.value, excludeId)) {
					dispatch(nameEl, 'ashlar-validate:set-custom', { error: 'name_taken' });
				}
			}
			if (codeEl) {
				codeEl.value = codeEl.value.trim();
				dispatch(codeEl, 'ashlar-validate:clear-custom', { error: 'code_taken' });
				if (hasDuplicateCategoryCode(rel.records('product_categories'), codeEl.value, excludeId)) {
					dispatch(codeEl, 'ashlar-validate:set-custom', { error: 'code_taken' });
				}
			}
		}
	};

	MeridianProducts.prototype._scopeQuery = function (e) {
		const id = window.Ashlar.router.current()?.params?.id || '';
		if (e.target.id === 'product-detail') {
			e.detail.filters = { id: [id] };
			return;
		}
		const field = e.target.getAttribute('data-meridian-product-related');
		if (!field) return;
		e.detail.filters = field === 'entity_id'
			? { [field]: [id], entity_type: ['products'] }
			: { [field]: [id] };
		if (field === 'entity_id') e.detail.sort = { field: 'created_at', direction: 'desc' };
	};

	MeridianProducts.prototype._populateModal = async function (modal) {
		const cfg = MODALS[modal.id];
		if (!cfg) return;
		const form = modal.querySelector('#' + cfg.formId);
		if (!form) return;
		const id = hashGet(modal.id) || '';
		modal.setAttribute('data-ashlar-modal-mode', id ? 'edit' : 'new');

		if (!id) {
			clearSelectValues(form);
			if (form.elements.id.value) ashlarFill(form, null);
			return;
		}

		const ver = (this._modalVer[modal.id] || 0) + 1;
		this._modalVer[modal.id] = ver;
		try {
			const store = await this._store(cfg.store);
			const record = store ? await store.getById(id) : null;
			if (ver !== this._modalVer[modal.id] || !modal.isConnected || !modal.open || hashGet(modal.id) !== id) return;
			if (!record) {
				this._toast(cfg.prefix, 'missing', 'error');
				return dispatch(modal, 'ashlar-modal:request-close', {});
			}
			ashlarFill(form, record);
		} catch (_) {
			if (modal.isConnected && modal.open) {
				this._toast(cfg.prefix, 'error', 'error');
				dispatch(modal, 'ashlar-modal:request-close', {});
			}
		}
	};

	MeridianProducts.prototype._refreshCategories = async function () {
		const filter = this.dom.querySelector('#product-category-filter');
		if (!filter) return;
		const ver = ++this._categoriesVer;
		const layer = this._layer();
		await layer?.meridianLocalPersistence?.ready;
		await layer?.meridianRelations?.settled;
		if (ver !== this._categoriesVer || !filter.isConnected) return;

		const categories = (this._relations()?.records('product_categories') || [])
			.slice()
			.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
		const categoryIds = new Set(categories.map((c) => c.id));

		let selected = hashFilterDecode(hashGet('products-category'))?.values || [];
		if (!selected.length && bootCategoryValues?.length) selected = bootCategoryValues;
		bootCategoryValues = null;

		syncCategories(this.dom, filter, categories, selected);
		const valid = selected.filter((id) => categoryIds.has(id));
		if (valid.length) {
			filter.setAttribute('data-ashlar-filter-values', valid.map(encodeURIComponent).join(','));
			if (!hashGet('products-category')) hashSet('products-category', hashFilterEncode('category_id', valid));
		} else if (selected.length) {
			filter.removeAttribute('data-ashlar-filter-values');
			hashSet('products-category', null);
		}
	};

	MeridianProducts.prototype.destroy = function () {
		this._categoriesVer++;
		for (const modalId of MODAL_IDS) this._modalVer[modalId] = (this._modalVer[modalId] || 0) + 1;
		this._ac.abort();
		delete this.dom.meridianProducts;
	};

	function MeridianProductsDirectory(dom) {
		this.dom = dom;
		defineAttrs(this, dom, DIR_ATTR_SPEC);
		const values = hashFilterDecode(hashGet('products-category'))?.values || [];
		if (values.length) {
			syncCategories(
				dom,
				dom.querySelector('#product-category-filter'),
				values.map((id) => ({ id, name: id })),
				values
			);
		}
		dispatch(dom, 'meridian-products:directory-ready', {});
	}

	MeridianProductsDirectory.prototype.destroy = function () {
		delete this.dom.meridianProductsDirectory;
	};

	registerComponent('data-meridian-products', 'meridianProducts', MeridianProducts, 'meridian-products', {
		attributes: MAIN_ATTRIBUTES
	});
	registerComponent('data-meridian-products-directory', 'meridianProductsDirectory', MeridianProductsDirectory, 'meridian-products-directory', {
		attributes: DIR_ATTRIBUTES
	});
})();
