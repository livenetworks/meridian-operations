/**
 * Meridian Operations — Operations Dashboard Coordinator (`data-meridian-dashboard`)
 * §9.5: 1) Computes live derived KPIs, monthly series, status breakdowns, Top Customers, and
 * Low-Stock products when `/` mounts or stores change; scopes `#dashboard-recent-activity`.
 * 2) Native `data-coordinator` owns the 4 plain `data-ashlar-stat` counts and `#dashboard-recent-activity`
 * (`activity_logs` store reads/updates); cross-store derived views need lightweight coordination.
 * 3) Listens on `this.dom` for `ashlar-router:navigated`, `meridian-data:ready`, `meridian-demo-reset:completed`,
 * `ashlar-{chart,list,table}:request-data`, `rows-rendered`, and `ashlar-data-store:created|updated|deleted|synced`.
 * 4) Calls `ashlarFill()` on `#dashboard-view`, `fillTableRows()`, and dispatches `ashlar-{chart,list,table}:set-data`.
 * 5) Pure math lives in `models/analytics-model.js`; zero `document.*`, `createElement`/`innerHTML`,
 * direct store writes, or UI display text in JS.
 */
import { computeDashboardSnapshot } from '../models/analytics-model.js';
import { isTempId, todayIso, getRelations, awaitDataReady, fillTableRows, reissueScopedRequests } from './_ui-helpers.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, createBatcher, dispatch, ashlarFill } = window.Ashlar;
	const DOM_ATTR = 'data-meridian-dashboard', DOM_PROP = 'meridianDashboard';
	const LOOKUP_ENTITIES = ['customers', 'product_categories', 'products', 'orders', 'order_items', 'payments', 'employees', 'projects', 'tasks'];
	const DERIVED_SOURCES = new Set(['dashboard-monthly-sales', 'dashboard-order-status', 'dashboard-project-status', 'dashboard-top-customers', 'dashboard-low-stock']);
	const ATTRS = { [DOM_ATTR]: { type: 'marker', description: 'Feeds live cross-store KPIs, charts, breakdowns, and tables on the Dashboard route' } };
	const sourceOf = (e) => e.detail?.source || ['chart', 'list', 'table'].map((k) => e.target?.getAttribute?.(`data-ashlar-${k}-source`)).find(Boolean) || '';

	function MeridianDashboard(dom) {
		this.dom = dom; defineAttrs(this, dom, attrSpec(ATTRS));
		this._ac = new AbortController(); this._ver = 0; this._job = Promise.resolve();
		this._schedule = createBatcher(() => { if (!this._ac.signal.aborted && dom[DOM_PROP] === this) this._job = this._refresh(); });
		const { signal } = this._ac, on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });
		const refresh = () => { if (dom.querySelector('#dashboard-view')) this._schedule(); };
		const busy = () => dom.hasAttribute('data-meridian-demo-reset-busy');
		on('ashlar-list:request-data', (e) => { if (e.target?.id === 'dashboard-recent-activity') Object.assign(e.detail, { sort: { field: 'created_at', direction: 'desc' }, limit: 10 }); }, true);
		on('ashlar-table:rows-rendered', (e) => { if (e.target?.id === 'dashboard-top-customers' || e.target?.id === 'dashboard-low-stock') fillTableRows(e.target); });
		for (const ev of ['ashlar-router:navigated', 'meridian-data:ready', 'meridian-demo-reset:completed']) on(ev, refresh);
		for (const ev of ['ashlar-chart:request-data', 'ashlar-list:request-data', 'ashlar-table:request-data']) on(ev, (e) => { if (DERIVED_SOURCES.has(sourceOf(e))) refresh(); });
		for (const ev of ['created', 'updated', 'deleted']) on('ashlar-data-store:' + ev, (e) => { if (!busy() && !isTempId(e.detail?.record?.id)) refresh(); });
		on('ashlar-data-store:synced', (e) => { if (!e.detail?.meta?.presenterRefresh && !busy()) refresh(); });
		reissueScopedRequests(dom, '#dashboard-recent-activity');
		refresh();
	}

	Object.defineProperty(MeridianDashboard.prototype, 'settled', { get: function () { return this._job; } });
	MeridianDashboard.prototype._refresh = async function () {
		const ver = ++this._ver;
		await awaitDataReady(this.dom);
		const view = ver === this._ver && !this._ac.signal.aborted && this.dom.querySelector('#dashboard-view'), rel = view && getRelations(this.dom);
		if (!view || !rel) return;
		const datasets = Object.fromEntries(LOOKUP_ENTITIES.map((k) => [k, rel.records(k)]));
		const snap = computeDashboardSnapshot(datasets, { today: todayIso(), topCustomersLimit: 8 });
		ashlarFill(view, snap.kpis);
		for (const [sel, ev, data] of [
			['#dashboard-monthly-revenue-chart', 'ashlar-chart:set-data', snap.monthlySales],
			['#dashboard-monthly-collections-chart', 'ashlar-chart:set-data', snap.monthlySales],
			['#dashboard-orders-status', 'ashlar-list:set-data', snap.ordersByStatus],
			['#dashboard-projects-status', 'ashlar-list:set-data', snap.projectsByStatus],
			['#dashboard-top-customers', 'ashlar-table:set-data', snap.topCustomers],
			['#dashboard-low-stock', 'ashlar-table:set-data', snap.lowStockProducts]
		]) {
			const el = view.querySelector(sel);
			if (el) dispatch(el, ev, { data, total: data.length, filtered: data.length });
		}
	};
	MeridianDashboard.prototype.destroy = function () { this._ver++; this._ac.abort(); delete this.dom[DOM_PROP]; };

	registerComponent(DOM_ATTR, DOM_PROP, MeridianDashboard, 'meridian-dashboard', { attributes: ATTRS });
})();
