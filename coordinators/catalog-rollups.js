/**
 * Meridian Operations — Catalog Rollups Coordinator (`data-meridian-catalog-rollups`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Problem it solves: Bridges catalog store mutations to pure domain calculations in
 *    `models/catalog-model.js`, keeping `products.stock_state` (`in_stock | low_stock | out_of_stock`)
 *    and `product_categories.products_count` persisted in IndexedDB.
 * 2. Why declarative HTML is not enough: `filter` and `sort` in `data-store` run on stored
 *    IndexedDB records before `setPresenters`, so `stock_state` and `products_count` must be persisted.
 * 3. Events listened to (only within `#meridian-catalog-domain` `this.dom`):
 *    `ashlar-data-store:created`, `ashlar-data-store:updated`, `ashlar-data-store:deleted`.
 * 4. Commands and events dispatched (CQS): `ashlar-data-coordinator:request-update`
 *    exclusively for records whose computed value differs from the stored value (idempotent).
 * 5. Strict boundaries: Thin event mediator over `reconcileCatalogRollups`. Operates strictly on
 *    `product_categories` and `products` within `this.dom`. Zero `document.*` calls.
 */
import { storeIdFor } from '../models/persistence-model.js';
import { reconcileCatalogRollups } from '../models/catalog-model.js';

(function () {
	'use strict';

	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, createBatcher, dispatch } = window.Ashlar;

	const DOM_SELECTOR = 'data-meridian-catalog-rollups';
	const DOM_ATTRIBUTE = 'meridianCatalogRollups';

	const ATTRIBUTES = {
		'data-meridian-catalog-rollups': {
			type: 'marker',
			description: 'Maintains stock_state on products and products_count on product_categories'
		}
	};
	const ATTR_SPEC = attrSpec(ATTRIBUTES);

	function MeridianCatalogRollups(dom) {
		this.dom = dom;
		defineAttrs(this, dom, ATTR_SPEC);

		this._destroyed = false;
		this._listeners = [];
		this._pending = false;
		this._chain = Promise.resolve();

		this._schedule = createBatcher(() => {
			if (this._alive()) this._enqueue();
		});

		this._on('ashlar-data-store:created', (e) => this._onChange(e));
		this._on('ashlar-data-store:updated', (e) => this._onChange(e));
		this._on('ashlar-data-store:deleted', (e) => this._onChange(e));
	}

	Object.defineProperty(MeridianCatalogRollups.prototype, 'settled', {
		get: function () {
			return this._waitSettled();
		}
	});

	MeridianCatalogRollups.prototype._alive = function () {
		return !this._destroyed && (!this.dom[DOM_ATTRIBUTE] || this.dom[DOM_ATTRIBUTE] === this);
	};

	MeridianCatalogRollups.prototype._isResetting = function () {
		return Boolean(this.dom.closest('[data-meridian-demo-reset-busy]'));
	};

	MeridianCatalogRollups.prototype._on = function (name, handler) {
		const listener = (e) => {
			if (!this._alive()) return;
			if (e.target && typeof e.target.closest === 'function' && e.target.closest('[' + DOM_SELECTOR + ']') === this.dom) {
				handler(e);
			}
		};
		this.dom.addEventListener(name, listener);
		this._listeners.push([name, listener]);
	};

	MeridianCatalogRollups.prototype._onChange = function (e) {
		if (this._isResetting()) return;
		const rec = e && e.detail && e.detail.record;
		if (rec && String(rec.id).startsWith('_temp_')) return;
		this._pending = true;
		this._schedule();
	};

	MeridianCatalogRollups.prototype._drainStores = async function () {
		const stores = [];
		for (const el of this.dom.querySelectorAll('[data-ashlar-data-store]')) {
			if (el.ashlarDataStore && el.ashlarDataStore.settled) stores.push(el.ashlarDataStore.settled);
		}
		if (stores.length) await Promise.all(stores);
	};

	MeridianCatalogRollups.prototype._enqueue = function () {
		const run = async () => {
			this._pending = false;
			if (!this._alive() || this._isResetting()) return;
			await this._drainStores();
			if (!this._alive() || this._isResetting()) return;

			const prdStore = this.dom.querySelector('#' + storeIdFor('products'))?.ashlarDataStore;
			const catStore = this.dom.querySelector('#' + storeIdFor('product_categories'))?.ashlarDataStore;
			const prdCoord = this.dom.querySelector('[data-ashlar-data-coordinator="products"]');
			const catCoord = this.dom.querySelector('[data-ashlar-data-coordinator="product_categories"]');
			if (!prdStore || !catStore) return;

			const [prdRes, catRes] = await Promise.all([prdStore.getAll({}), catStore.getAll({})]);
			if (!this._alive() || this._isResetting()) return;

			const { productPatches, categoryPatches } = reconcileCatalogRollups(prdRes.data, catRes.data);
			if (prdCoord) {
				for (const patch of productPatches) dispatch(prdCoord, 'ashlar-data-coordinator:request-update', patch);
			}
			if (catCoord) {
				for (const patch of categoryPatches) dispatch(catCoord, 'ashlar-data-coordinator:request-update', patch);
			}

			await this._drainStores();
		};
		this._chain = this._chain.then(run, run);
	};

	MeridianCatalogRollups.prototype._waitSettled = async function () {
		let guard = 0;
		do {
			if (this._pending) await new Promise((r) => queueMicrotask(r));
			await this._drainStores();
			await this._chain;
			guard++;
		} while (this._pending && guard < 10);
		await this._drainStores();
	};

	MeridianCatalogRollups.prototype.destroy = function () {
		if (this._destroyed) return;
		this._destroyed = true;
		for (const [name, listener] of this._listeners) {
			this.dom.removeEventListener(name, listener);
		}
		this._listeners = [];
		delete this.dom[DOM_ATTRIBUTE];
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianCatalogRollups, 'meridian-catalog-rollups', {
		attributes: ATTRIBUTES
	});
})();
