/**
 * Meridian Operations — Commercial & Ledger Rollups Coordinator (`data-meridian-ledger-rollups`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Problem it solves: Bridges commercial store mutations to pure financial calculations in
 *    `models/ledger-model.js`, synchronizing `order_items.line_total`, `orders.*` financials,
 *    and `customers.*` receivables in IndexedDB for Scenarios B and D.
 * 2. Why declarative HTML is not enough: Totals, VAT (18%), collected funds (`Completed` payments),
 *    and open receivables (excluding `Cancelled` orders) must be persisted in IndexedDB so
 *    `data-store` filter/sort queries, Dashboard, and Reports operate on accurate numbers.
 * 3. Events listened to (only within `#meridian-ledger-domain` `this.dom`):
 *    `ashlar-data-store:created`, `ashlar-data-store:updated`, `ashlar-data-store:deleted`.
 * 4. Commands and events dispatched (CQS): `ashlar-data-coordinator:request-update` only for
 *    records with changed derived figures (idempotent).
 * 5. Strict boundaries: Thin event mediator over `reconcileLedgerRollups`. Operates exclusively on
 *    `customers`, `orders`, `order_items`, and `payments` within `this.dom`. Zero `document.*` calls.
 */
import { storeIdFor } from '../models/persistence-model.js';
import { reconcileLedgerRollups } from '../models/ledger-model.js';

(function () {
	'use strict';

	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, createBatcher, dispatch } = window.Ashlar;

	const DOM_SELECTOR = 'data-meridian-ledger-rollups';
	const DOM_ATTRIBUTE = 'meridianLedgerRollups';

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

	Object.defineProperty(MeridianLedgerRollups.prototype, 'settled', {
		get: function () {
			return this._waitSettled();
		}
	});

	MeridianLedgerRollups.prototype._alive = function () {
		return !this._destroyed && (!this.dom[DOM_ATTRIBUTE] || this.dom[DOM_ATTRIBUTE] === this);
	};

	MeridianLedgerRollups.prototype._isResetting = function () {
		return Boolean(this.dom.closest('[data-meridian-demo-reset-busy]'));
	};

	MeridianLedgerRollups.prototype._on = function (name, handler) {
		const listener = (e) => {
			if (!this._alive()) return;
			if (e.target && typeof e.target.closest === 'function' && e.target.closest('[' + DOM_SELECTOR + ']') === this.dom) {
				handler(e);
			}
		};
		this.dom.addEventListener(name, listener);
		this._listeners.push([name, listener]);
	};

	MeridianLedgerRollups.prototype._onChange = function (e) {
		if (this._isResetting()) return;
		const { record: rec, previous, store } = e.detail;
		if (rec && String(rec.id).startsWith('_temp_')) return;
		// Customer profile edits do not enter any ledger calculation. Keep
		// reconciliation for new IDs and changes to the stored balance fields.
		if (store === storeIdFor('customers') && previous && rec?.id === previous.id &&
			['orders_count', 'active_orders_count', 'total_ordered', 'total_paid', 'open_receivables']
				.every(field => previous[field] === rec[field])) return;
		this._pending = true;
		this._schedule();
	};

	MeridianLedgerRollups.prototype._drainStores = async function () {
		const stores = [];
		for (const el of this.dom.querySelectorAll('[data-ashlar-data-store]')) {
			if (el.ashlarDataStore && el.ashlarDataStore.settled) stores.push(el.ashlarDataStore.settled);
		}
		if (stores.length) await Promise.all(stores);
	};

	MeridianLedgerRollups.prototype._enqueue = function () {
		const run = async () => {
			this._pending = false;
			if (!this._alive() || this._isResetting()) return;
			await this._drainStores();
			if (!this._alive() || this._isResetting()) return;

			const cusStore = this.dom.querySelector('#' + storeIdFor('customers'))?.ashlarDataStore;
			const ordStore = this.dom.querySelector('#' + storeIdFor('orders'))?.ashlarDataStore;
			const itmStore = this.dom.querySelector('#' + storeIdFor('order_items'))?.ashlarDataStore;
			const payStore = this.dom.querySelector('#' + storeIdFor('payments'))?.ashlarDataStore;
			if (!cusStore || !ordStore || !itmStore || !payStore) return;

			const [cusRes, ordRes, itmRes, payRes] = await Promise.all([
				cusStore.getAll({}),
				ordStore.getAll({}),
				itmStore.getAll({}),
				payStore.getAll({})
			]);
			if (!this._alive() || this._isResetting()) return;

			const { itemPatches, orderPatches, customerPatches } = reconcileLedgerRollups({
				customers: cusRes.data,
				orders: ordRes.data,
				orderItems: itmRes.data,
				payments: payRes.data
			});

			const itmCoord = this.dom.querySelector('[data-ashlar-data-coordinator="order_items"]');
			const ordCoord = this.dom.querySelector('[data-ashlar-data-coordinator="orders"]');
			const cusCoord = this.dom.querySelector('[data-ashlar-data-coordinator="customers"]');

			if (itmCoord) {
				for (const patch of itemPatches) dispatch(itmCoord, 'ashlar-data-coordinator:request-update', patch);
			}
			if (ordCoord) {
				for (const patch of orderPatches) dispatch(ordCoord, 'ashlar-data-coordinator:request-update', patch);
			}
			if (cusCoord) {
				for (const patch of customerPatches) dispatch(cusCoord, 'ashlar-data-coordinator:request-update', patch);
			}

			await this._drainStores();
		};
		this._chain = this._chain.then(run, run);
	};

	MeridianLedgerRollups.prototype._waitSettled = async function () {
		let guard = 0;
		do {
			if (this._pending) await new Promise((r) => queueMicrotask(r));
			await this._drainStores();
			await this._chain;
			guard++;
		} while (this._pending && guard < 10);
		await this._drainStores();
	};

	MeridianLedgerRollups.prototype.destroy = function () {
		if (this._destroyed) return;
		this._destroyed = true;
		for (const [name, listener] of this._listeners) {
			this.dom.removeEventListener(name, listener);
		}
		this._listeners = [];
		delete this.dom[DOM_ATTRIBUTE];
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianLedgerRollups, 'meridian-ledger-rollups', {
		attributes: ATTRIBUTES
	});
})();
