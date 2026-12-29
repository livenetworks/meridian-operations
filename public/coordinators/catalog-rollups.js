/**
 * Meridian Operations — Catalog Rollups Coordinator (`data-meridian-catalog-rollups`)
 * §9.5: 1) Persists `products.stock_state` and `product_categories.products_count` from `catalog-model.js`.
 * 2) `data-store` filter/sort run on stored IndexedDB records before presenters attach.
 * 3) Listens on `this.dom` for `ashlar-data-store:created|updated|deleted`.
 * 4) Dispatches `ashlar-data-coordinator:request-update` only for changed records (idempotent).
 * 5) Operates strictly on `product_categories` and `products` via `_rollup-runner.js`. Zero `document.*`.
 */
import { reconcileCatalogRollups } from '../models/catalog-model.js';
import { createRollupRunner } from './_rollup-runner.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec } = window.Ashlar;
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
		this._runner = createRollupRunner(this, {
			selector: DOM_SELECTOR,
			prop: DOM_ATTRIBUTE,
			entities: ['products', 'product_categories'],
			compute: ({ products, product_categories }) => {
				const { productPatches, categoryPatches } = reconcileCatalogRollups(products, product_categories);
				return { products: productPatches, product_categories: categoryPatches };
			}
		});
	}

	Object.defineProperty(MeridianCatalogRollups.prototype, 'settled', {
		get: function () { return this._runner.settled(); }
	});

	MeridianCatalogRollups.prototype.destroy = function () {
		this._runner.destroy();
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianCatalogRollups, 'meridian-catalog-rollups', { attributes: ATTRIBUTES });
})();
