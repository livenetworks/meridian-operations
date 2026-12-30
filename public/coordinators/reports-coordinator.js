/**
 * Meridian Operations — Operations Reports Coordinator (`data-meridian-reports`)
 * §9.5: 1) Feeds all 8 live Reports tabs on `/reports` from shared IndexedDB stores, reconciles
 * dynamic Category/Department filters, and handles local filter/search/sort queries.
 * 2) Native Ashlar owns tabs, chart SVG geometry, tables, search, filter, sort & clear actions;
 * cross-store derived reports cannot be served by a single-entity `data-coordinator`.
 * 3) Listens on `this.dom` for `ashlar-router:navigated`, `meridian-data:ready`, `meridian-demo-reset:completed`,
 * `meridian-reports:panel-ready`, `ashlar-{search,filter}:change`, `ashlar-{chart,list,table}:request-data`,
 * `ashlar-table:rows-rendered`, and `ashlar-data-store:*`.
 * 4) Prevents default on isolated report leaf-host search/filter events, fills KPIs/rows,
 * reconciles dynamic filter options, and dispatches `ashlar-{chart,list,table}:set-data`.
 * 5) Pure math lives in `models/reports-model.js`; zero `document.*`, `createElement`/`innerHTML`,
 * direct store writes, or UI display text in JS.
 */
import { computeReportsSnapshot, queryReportRows, summarizeReportSection } from '../models/reports-model.js';
import { todayIso, getRelations, awaitDataReady, fillTableRows, captureBootFilter, reconcileHashedFilter, registerFilterSeed, readAnalyticsDatasets, bindDerivedRefresh } from './_ui-helpers.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;
	const { registerComponent, defineAttrs, attrSpec, createBatcher, dispatch, ashlarFill, getLocale } = window.Ashlar;
	const DOM_ATTR = 'data-meridian-reports', DOM_PROP = 'meridianReports';
	const ATTRS = { [DOM_ATTR]: { type: 'marker', description: 'Feeds all 8 live cross-store report tabs, KPIs, charts, filters, and tables on /reports' } };
	const REPORTS = [
		['monthly-sales', ['month', 'quarter'], ['#report-monthly-revenue-chart', '#report-monthly-collections-chart']],
		['customer-sales', ['company_name', 'country', 'status']],
		['product-sales', ['name', 'sku', 'category_name', 'status']],
		['receivables', ['order_number', 'customer_name', 'status', 'payment_status', 'aging_bucket']],
		['order-status', ['status'], ['#report-order-status-chart']],
		['project-status', ['name', 'customer_name', 'manager_name', 'status', 'priority', 'delay_risk'], ['#report-project-budget-chart'], '#report-project-status-breakdown'],
		['employee-workload', ['full_name', 'position', 'department', 'status', 'workload_level']],
		['low-stock', ['name', 'sku', 'category_name', 'stock_state']]
	].map(([key, searchFields, charts = [], listSel = '']) => ({ key, id: 'report-' + key, searchFields, charts, listSel }));
	const TABLES = new Set(REPORTS.map((r) => r.id)), SOURCES = new Set(REPORTS.map((r) => r.id + '-source'));
	const FILTERS = new Set(REPORTS.map((r) => r.id + '-filter')), DERIVED = new Set([...SOURCES, 'report-project-status-breakdown']);
	const DYN = [
		['data-meridian-report-products-panel', 'meridianReportProductsPanel', { sel: '#report-product-category-filter', hashKey: 'report-product-category', fk: 'category_id', valKey: 'id', labelKey: 'name', tpl: 'report-product-category-option' }, 'categories'],
		['data-meridian-report-employees-panel', 'meridianReportEmployeesPanel', { sel: '#report-employee-department-filter', hashKey: 'report-employee-department', fk: 'department', valKey: 'department', labelKey: 'department', tpl: 'report-employee-department-option' }, 'departments'],
		['data-meridian-report-low-stock-panel', 'meridianReportLowStockPanel', { sel: '#report-low-stock-category-filter', hashKey: 'report-low-stock-category', fk: 'category_id', valKey: 'id', labelKey: 'name', tpl: 'report-low-stock-category-option' }, 'categories']
	].map(([attr, prop, cfg, kind]) => ({ attr, prop, cfg, kind, boot: captureBootFilter((p) => p === '/reports', cfg.hashKey) }));
	const readFilters = (view, fid) => {
		const f = {};
		for (const el of view.querySelectorAll(`[data-ashlar-filter="${fid}"] input[data-ashlar-filter-key]:not([data-ashlar-filter-reset]):checked`)) {
			const k = el.getAttribute('data-ashlar-filter-key'), v = el.getAttribute('data-ashlar-filter-value') || el.value;
			if (k && v !== '') (f[k] ??= []).push(v);
		}
		return f;
	};

	function MeridianReports(dom) {
		this.dom = dom; defineAttrs(this, dom, attrSpec(ATTRS));
		this._ac = new AbortController(); this._ver = 0; this._job = Promise.resolve();
		this._schedule = createBatcher(() => { if (!this._ac.signal.aborted && dom[DOM_PROP] === this) this._job = this._refresh(); });
		const { signal } = this._ac, on = (t, fn) => dom.addEventListener(t, fn, { signal });
		const refresh = () => { if (dom.querySelector('#reports-view')) this._schedule(); };
		on('ashlar-search:change', (e) => { if (SOURCES.has(e.target?.id)) { e.preventDefault(); refresh(); } });
		on('ashlar-filter:change', (e) => { if (FILTERS.has(e.target?.id)) { e.preventDefault(); refresh(); } });
		on('ashlar-table:rows-rendered', (e) => { if (TABLES.has(e.target?.id)) fillTableRows(e.target); });
		bindDerivedRefresh(dom, signal, DERIVED, ['ashlar-router:navigated', 'meridian-reports:panel-ready'], refresh);
		refresh();
	}
	Object.defineProperty(MeridianReports.prototype, 'settled', { get: function () { return this._job; } });
	MeridianReports.prototype._refresh = async function () {
		const ver = ++this._ver; await awaitDataReady(this.dom);
		const view = ver === this._ver && !this._ac.signal.aborted && this.dom.querySelector('#reports-view'), rel = view && getRelations(this.dom);
		if (!view || !rel) return;
		const datasets = readAnalyticsDatasets(rel), today = todayIso();
		const opts = {
			categories: datasets.product_categories.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))),
			departments: [...new Set(datasets.employees.map((r) => r.department).filter(Boolean))].sort().map((department) => ({ department }))
		};
		for (const d of DYN) reconcileHashedFilter(view, d.cfg, opts[d.kind], d.boot);
		const snap = computeReportsSnapshot(datasets, { today }), collator = new Intl.Collator(getLocale?.(view) || undefined, { sensitivity: 'base' });
		for (const r of REPORTS) {
			const tableEl = view.querySelector('#' + r.id), sourceEl = view.querySelector('#' + r.id + '-source');
			const search = sourceEl?.ashlarSearch?.term ?? sourceEl?.getAttribute('data-ashlar-search') ?? '';
			const q = queryReportRows(snap.byKey[r.key] || [], { filters: readFilters(view, r.id + '-filter'), search, sort: tableEl?.ashlarTable?.currentSort || null }, r.searchFields, collator);
			const s = summarizeReportSection(r.key, q.data, { today }), kpiEl = view.querySelector('#' + r.id + '-kpis'), listEl = r.listSel && view.querySelector(r.listSel);
			if (kpiEl) ashlarFill(kpiEl, s.kpis);
			for (const sel of r.charts) { const el = view.querySelector(sel); if (el) dispatch(el, 'ashlar-chart:set-data', { data: s.chartData, total: s.chartData.length, filtered: s.chartData.length }); }
			if (listEl) dispatch(listEl, 'ashlar-list:set-data', { data: s.breakdownData, total: s.breakdownData.length, filtered: s.breakdownData.length });
			if (tableEl) dispatch(tableEl, 'ashlar-table:set-data', { data: q.data, total: q.total, filtered: q.filtered, search });
		}
	};
	MeridianReports.prototype.destroy = function () { this._ver++; this._ac.abort(); delete this.dom[DOM_PROP]; };
	registerComponent(DOM_ATTR, DOM_PROP, MeridianReports, 'meridian-reports', { attributes: ATTRS });
	for (const d of DYN) registerFilterSeed(d.attr, d.prop, d.cfg, 'meridian-reports:panel-ready');
})();
