/**
 * Meridian Operations — Commercial & Ledger Rollups Coordinator (`data-meridian-ledger-rollups`)
 * §9.5: 1) Persists `order_items.line_total`, `orders.*` financials, and `customers.*` receivables (Scenarios B & D).
 * 2) Totals, VAT (18%), collected funds, and open receivables must live in IndexedDB for queries and reports.
 * 3) Listens on `this.dom` for `ashlar-data-store:created|updated|deleted` (skipping non-balance customer edits).
 * 4) Dispatches `ashlar-data-coordinator:request-update` only for changed records (idempotent).
 * 5) Operates strictly on `customers`, `orders`, `order_items`, and `payments` via `_rollup-runner.js`. Zero `document.*`.
 */
import { storeIdFor } from '../models/persistence-model.js';
import { reconcileLedgerRollups } from '../models/ledger-model.js';
import { createRollupRunner } from './_rollup-runner.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec } = window.Ashlar;
	const DOM_SELECTOR = 'data-meridian-ledger-rollups';
	const DOM_ATTRIBUTE = 'meridianLedgerRollups';
	const BALANCE_FIELDS = ['orders_count', 'active_orders_count', 'total_ordered', 'total_paid', 'open_receivables'];
	const ATTRIBUTES = {
		'data-meridian-ledger-rollups': {
			type: 'marker',
			description: 'Reconciles line totals, order financials, payment balances, and customer receivables'
		}
	};
	const ATTR_SPEC = attrSpec(ATTRIBUTES);

	function MeridianLedgerRollups(dom) {
		this.dom = dom;
		defineAttrs(this, dom, ATTR_SPEC);
		this._runner = createRollupRunner(this, {
			selector: DOM_SELECTOR,
			prop: DOM_ATTRIBUTE,
			entities: ['customers', 'orders', 'order_items', 'payments'],
			shouldSkip: ({ record: rec, previous, store }) =>
				store === storeIdFor('customers') && previous && rec?.id === previous.id &&
				BALANCE_FIELDS.every((f) => previous[f] === rec[f]),
			compute: ({ customers, orders, order_items, payments }) => {
				const { itemPatches, orderPatches, customerPatches } = reconcileLedgerRollups({
					customers, orders, orderItems: order_items, payments
				});
				return { order_items: itemPatches, orders: orderPatches, customers: customerPatches };
			}
		});
	}

	Object.defineProperty(MeridianLedgerRollups.prototype, 'settled', {
		get: function () { return this._runner.settled(); }
	});

	MeridianLedgerRollups.prototype.destroy = function () {
		this._runner.destroy();
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianLedgerRollups, 'meridian-ledger-rollups', { attributes: ATTRIBUTES });
})();
