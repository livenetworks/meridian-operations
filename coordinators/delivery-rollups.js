/**
 * Meridian Operations — Project Delivery & Workforce Rollups Coordinator (`data-meridian-delivery-rollups`)
 * §9.5: 1) Persists `tasks.is_overdue`, `projects.progress`/counters, and `employees.workload_level`/counters (Scenario E).
 * 2) Progress and workload are derived strictly across tasks and projects, not user inputs.
 * 3) Listens on `this.dom` for `ashlar-data-store:created|updated|deleted`.
 * 4) Dispatches `ashlar-data-coordinator:request-update` only for changed records (idempotent).
 * 5) Operates strictly on `employees`, `projects`, and `tasks` via `_rollup-runner.js`. Zero `document.*`.
 */
import { reconcileDeliveryRollups } from '../models/delivery-model.js';
import { createRollupRunner } from './_rollup-runner.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec } = window.Ashlar;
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
		this._runner = createRollupRunner(this, {
			selector: DOM_SELECTOR,
			prop: DOM_ATTRIBUTE,
			entities: ['employees', 'projects', 'tasks'],
			compute: ({ employees, projects, tasks }) => {
				const todayIso = new Date().toISOString().slice(0, 10);
				const { taskPatches, projectPatches, employeePatches } = reconcileDeliveryRollups({ employees, projects, tasks }, todayIso);
				return { tasks: taskPatches, projects: projectPatches, employees: employeePatches };
			}
		});
	}

	Object.defineProperty(MeridianDeliveryRollups.prototype, 'settled', {
		get: function () { return this._runner.settled(); }
	});

	MeridianDeliveryRollups.prototype.destroy = function () {
		this._runner.destroy();
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianDeliveryRollups, 'meridian-delivery-rollups', { attributes: ATTRIBUTES });
})();
