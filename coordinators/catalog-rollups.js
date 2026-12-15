/**
 * Meridian Operations — Catalog Rollups Coordinator (`data-meridian-catalog-rollups`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Problem it solves: Maintains derived fields in the catalog subtree:
 *    `products.stock_state` (`in_stock | low_stock | out_of_stock`) and
 *    `product_categories.products_count` (total products per category).
 * 2. Why declarative HTML is not enough: `filter` and `sort` in `data-store` operate on
 *    persisted IndexedDB fields before `setPresenters`, so `stock_state` and `products_count`
 *    must be persisted and synchronized on every stock or category change.
 * 3. Events listened to (only within `#meridian-catalog-domain` `this.dom`):
 *    `ashlar-data-store:created`, `ashlar-data-store:updated`, `ashlar-data-store:deleted`.
 * 4. Commands and events dispatched (CQS): `ashlar-data-coordinator:request-update`
 *    exclusively for records whose computed value differs from the stored value (idempotent).
 * 5. Strict boundaries: Operates strictly on `product_categories` and `products` within its own `this.dom`.
 *    Does not access orders, payments, projects, modals, or toasts. Zero `document.*` calls.
 */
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

	function computeStockState(stockQty, minStockQty) {
		const qty = Math.max(0, Math.trunc(Number(stockQty) || 0));
		const minQty = Math.max(0, Math.trunc(Number(minStockQty) || 0));
		if (qty === 0) return 'out_of_stock';
		if (qty <= minQty) return 'low_stock';
		return 'in_stock';
	}

	function MeridianCatalogRollups(dom) {
		this.dom = dom;
		defineAttrs(this, dom, ATTR_SPEC);

		this._destroyed = false;
		this._listeners = [];
		this._pending = false;
		this._chain = Promise.resolve();
		this._inflight = [];

		this._schedule = createBatcher(() => {
			if (this._alive()) this._enqueue();
		});

		this._on('ashlar-data-coordinator:request-update', () => this._track(), true);
		this._on('ashlar-data-store:created', (e) => this._onChange(e));
		this._on('ashlar-data-store:updated', (e) => { this._ack(); this._onChange(e); });
		this._on('ashlar-data-store:deleted', (e) => this._onChange(e));
		this._on('ashlar-data-store:mutation-error', () => this._ack());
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

	MeridianCatalogRollups.prototype._on = function (name, handler, useCapture) {
		const cap = Boolean(useCapture);
		const listener = (e) => {
			if (!this._alive()) return;
			if (e.target && typeof e.target.closest === 'function' && e.target.closest('[' + DOM_SELECTOR + ']') === this.dom) {
				handler(e);
			}
		};
		this.dom.addEventListener(name, listener, cap);
		this._listeners.push([name, listener, cap]);
	};

	MeridianCatalogRollups.prototype._track = function () {
		let resolveFn;
		const p = new Promise((r) => { resolveFn = r; });
		p._resolve = resolveFn;
		this._inflight.push(p);
	};

	MeridianCatalogRollups.prototype._ack = function () {
		if (this._inflight.length) this._inflight.shift()._resolve();
	};

	MeridianCatalogRollups.prototype._onChange = function (e) {
		if (this._isResetting()) return;
		const rec = e && e.detail && e.detail.record;
		if (rec && String(rec.id).startsWith('_temp_')) return;
		this._pending = true;
		this._schedule();
	};

	MeridianCatalogRollups.prototype._drain = async function () {
		while (this._inflight.length) await Promise.all(this._inflight.slice());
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
			await this._drain();
			if (!this._alive() || this._isResetting()) return;

			const prdEl = this.dom.querySelector('[data-ashlar-data-store]#products');
			const catEl = this.dom.querySelector('[data-ashlar-data-store]#product_categories');
			const prdCoord = this.dom.querySelector('[data-ashlar-data-coordinator="products"]');
			const catCoord = this.dom.querySelector('[data-ashlar-data-coordinator="product_categories"]');
			if (!prdEl?.ashlarDataStore || !catEl?.ashlarDataStore) return;

			const [prdRes, catRes] = await Promise.all([
				prdEl.ashlarDataStore.getAll({}),
				catEl.ashlarDataStore.getAll({})
			]);
			if (!this._alive()) return;

			const counts = new Map();
			for (const prd of prdRes.data) {
				if (String(prd.id).startsWith('_temp_')) continue;
				counts.set(prd.category_id, (counts.get(prd.category_id) || 0) + 1);
				const nextState = computeStockState(prd.stock_qty, prd.min_stock_qty);
				if (prd.stock_state !== nextState && prdCoord) {
					dispatch(prdCoord, 'ashlar-data-coordinator:request-update', {
						id: prd.id,
						data: { stock_state: nextState }
					});
				}
			}

			for (const cat of catRes.data) {
				if (String(cat.id).startsWith('_temp_')) continue;
				const nextCount = counts.get(cat.id) || 0;
				if (cat.products_count !== nextCount && catCoord) {
					dispatch(catCoord, 'ashlar-data-coordinator:request-update', {
						id: cat.id,
						data: { products_count: nextCount }
					});
				}
			}

			await this._drain();
		};
		this._chain = this._chain.then(run, run);
	};

	MeridianCatalogRollups.prototype._waitSettled = async function () {
		let guard = 0;
		do {
			if (this._pending) await new Promise((r) => queueMicrotask(r));
			await this._drain();
			await this._chain;
			guard++;
		} while ((this._pending || this._inflight.length > 0) && guard < 10);
		await this._drain();
	};

	MeridianCatalogRollups.prototype.destroy = function () {
		if (this._destroyed) return;
		this._destroyed = true;
		for (const [name, listener, cap] of this._listeners) {
			this.dom.removeEventListener(name, listener, cap);
		}
		this._listeners = [];
		while (this._inflight.length) this._inflight.shift()._resolve();
		delete this.dom[DOM_ATTRIBUTE];
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianCatalogRollups, 'meridian-catalog-rollups', {
		attributes: ATTRIBUTES
	});
})();
