/**
 * Meridian Operations — Project Delivery & Workforce Rollups Coordinator (`data-meridian-delivery-rollups`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Problem it solves: Bridges delivery store mutations to pure operational calculations in
 *    `models/delivery-model.js`, maintaining `tasks.is_overdue`, `projects.progress` & task counters,
 *    and `employees.workload_level` & task/project counters (Scenario E).
 * 2. Why declarative HTML is not enough: Project progress is computed strictly from tasks
 *    (no manual input), and employee workload depends on active (`!= Completed`) tasks.
 * 3. Events listened to (only within `#meridian-delivery-domain` `this.dom`):
 *    `ashlar-data-store:created`, `ashlar-data-store:updated`, `ashlar-data-store:deleted`.
 * 4. Commands and events dispatched (CQS): `ashlar-data-coordinator:request-update` only for
 *    records with changed derived fields (idempotent).
 * 5. Strict boundaries: Thin event mediator over `reconcileDeliveryRollups`. Operates exclusively on
 *    `employees`, `projects`, and `tasks` within `this.dom`. Zero `document.*` calls.
 */
import { storeIdFor } from '../models/persistence-model.js';
import { reconcileDeliveryRollups } from '../models/delivery-model.js';

(function () {
	'use strict';

	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, createBatcher, dispatch } = window.Ashlar;

	const DOM_SELECTOR = 'data-meridian-delivery-rollups';
	const DOM_ATTRIBUTE = 'meridianDeliveryRollups';

	const ATTRIBUTES = {
		'data-meridian-delivery-rollups': {
			type: 'marker',
			description: 'Reconciles task overdue flags, project completion progress, and employee workload levels'
		}
	};
	const ATTR_SPEC = attrSpec(ATTRIBUTES);

	function MeridianDeliveryRollups(dom) {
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

	Object.defineProperty(MeridianDeliveryRollups.prototype, 'settled', {
		get: function () {
			return this._waitSettled();
		}
	});

	MeridianDeliveryRollups.prototype._alive = function () {
		return !this._destroyed && (!this.dom[DOM_ATTRIBUTE] || this.dom[DOM_ATTRIBUTE] === this);
	};

	MeridianDeliveryRollups.prototype._isResetting = function () {
		return Boolean(this.dom.closest('[data-meridian-demo-reset-busy]'));
	};

	MeridianDeliveryRollups.prototype._on = function (name, handler) {
		const listener = (e) => {
			if (!this._alive()) return;
			if (e.target && typeof e.target.closest === 'function' && e.target.closest('[' + DOM_SELECTOR + ']') === this.dom) {
				handler(e);
			}
		};
		this.dom.addEventListener(name, listener);
		this._listeners.push([name, listener]);
	};

	MeridianDeliveryRollups.prototype._onChange = function (e) {
		if (this._isResetting()) return;
		const rec = e && e.detail && e.detail.record;
		if (rec && String(rec.id).startsWith('_temp_')) return;
		this._pending = true;
		this._schedule();
	};

	MeridianDeliveryRollups.prototype._drainStores = async function () {
		const stores = [];
		for (const el of this.dom.querySelectorAll('[data-ashlar-data-store]')) {
			if (el.ashlarDataStore && el.ashlarDataStore.settled) stores.push(el.ashlarDataStore.settled);
		}
		if (stores.length) await Promise.all(stores);
	};

	MeridianDeliveryRollups.prototype._enqueue = function () {
		const run = async () => {
			this._pending = false;
			if (!this._alive() || this._isResetting()) return;
			await this._drainStores();
			if (!this._alive() || this._isResetting()) return;

			const empStore = this.dom.querySelector('#' + storeIdFor('employees'))?.ashlarDataStore;
			const prjStore = this.dom.querySelector('#' + storeIdFor('projects'))?.ashlarDataStore;
			const tskStore = this.dom.querySelector('#' + storeIdFor('tasks'))?.ashlarDataStore;
			if (!empStore || !prjStore || !tskStore) return;

			const [empRes, prjRes, tskRes] = await Promise.all([
				empStore.getAll({}),
				prjStore.getAll({}),
				tskStore.getAll({})
			]);
			if (!this._alive() || this._isResetting()) return;

			const todayIso = new Date().toISOString().slice(0, 10);
			const { taskPatches, projectPatches, employeePatches } = reconcileDeliveryRollups({
				employees: empRes.data,
				projects: prjRes.data,
				tasks: tskRes.data
			}, todayIso);

			const tskCoord = this.dom.querySelector('[data-ashlar-data-coordinator="tasks"]');
			const prjCoord = this.dom.querySelector('[data-ashlar-data-coordinator="projects"]');
			const empCoord = this.dom.querySelector('[data-ashlar-data-coordinator="employees"]');

			if (tskCoord) {
				for (const patch of taskPatches) dispatch(tskCoord, 'ashlar-data-coordinator:request-update', patch);
			}
			if (prjCoord) {
				for (const patch of projectPatches) dispatch(prjCoord, 'ashlar-data-coordinator:request-update', patch);
			}
			if (empCoord) {
				for (const patch of employeePatches) dispatch(empCoord, 'ashlar-data-coordinator:request-update', patch);
			}

			await this._drainStores();
		};
		this._chain = this._chain.then(run, run);
	};

	MeridianDeliveryRollups.prototype._waitSettled = async function () {
		let guard = 0;
		do {
			if (this._pending) await new Promise((r) => queueMicrotask(r));
			await this._drainStores();
			await this._chain;
			guard++;
		} while (this._pending && guard < 10);
		await this._drainStores();
	};

	MeridianDeliveryRollups.prototype.destroy = function () {
		if (this._destroyed) return;
		this._destroyed = true;
		for (const [name, listener] of this._listeners) {
			this.dom.removeEventListener(name, listener);
		}
		this._listeners = [];
		delete this.dom[DOM_ATTRIBUTE];
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianDeliveryRollups, 'meridian-delivery-rollups', {
		attributes: ATTRIBUTES
	});
})();
