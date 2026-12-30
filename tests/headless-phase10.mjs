import assert from 'node:assert/strict';
import { launchDemo, waitForDataLayerReady } from './headless-helpers.mjs';
import { computeDashboardSnapshot } from '../models/analytics-model.js';
import { computeReportsSnapshot, summarizeReportSection } from '../models/reports-model.js';

const ENTITIES = ['customers', 'product_categories', 'products', 'orders', 'order_items', 'payments', 'employees', 'projects', 'tasks', 'activity_logs'];
const fmt = (n, d = 0) => new Intl.NumberFormat('en', { maximumFractionDigits: d }).format(n);
const REPORT_SPECS = [
	['monthly-sales', ['#report-monthly-revenue-chart', '#report-monthly-collections-chart']],
	['customer-sales'], ['product-sales'], ['receivables'],
	['order-status', ['#report-order-status-chart']],
	['project-status', ['#report-project-budget-chart'], '#report-project-status-breakdown'],
	['employee-workload'], ['low-stock']
].map(([key, charts = [], listSel = '']) => ({ key, tableId: 'report-' + key, charts, listSel }));

const readIdb = (page) => page.evaluate(async (entities) => ({
	datasets: Object.fromEntries(await Promise.all(entities.map(async (e) => [e, (await document.getElementById('meridian_' + e)?.ashlarDataStore?.getAll({}))?.data || []]))),
	today: new Date().toISOString().slice(0, 10)
}), ENTITIES);

async function settleReports(page) {
	await page.evaluate(async () => {
		const shell = document.getElementById('meridian-shell'), layer = document.getElementById('meridian-data-layer');
		const domains = ['meridian-ledger-domain', 'meridian-catalog-domain', 'meridian-delivery-domain'];
		for (let i = 0; i < 4; i++) {
			await Promise.all([
				layer?.meridianLocalPersistence?.settled, layer?.meridianActivityLogger?.settled, layer?.meridianRelations?.settled,
				...domains.map((id) => { const d = document.getElementById(id); return d?.meridianLedgerRollups?.settled || d?.meridianCatalogRollups?.settled || d?.meridianDeliveryRollups?.settled; }),
				shell?.meridianReports?.settled, shell?.meridianDashboard?.settled
			]);
		}
	});
	await page.waitForSelector('#reports-tabs');
	await page.waitForFunction(() => (
		document.querySelectorAll('#report-monthly-sales tbody tr[data-ashlar-table-row-id]').length > 0 &&
		document.querySelectorAll('#report-low-stock tbody tr[data-ashlar-table-row-id]').length > 0 &&
		Boolean(document.querySelector('#report-monthly-revenue-chart [data-ashlar-chart-line]')?.getAttribute('points'))
	), { timeout: 10000 });
}

async function waitForRoute(page, path) {
	await page.waitForFunction((p) => location.pathname === p, {}, path);
	await page.waitForSelector('#app-outlet .page-header');
	await page.waitForFunction(() => document.getAnimations({ subtree: true }).every((a) => a.playState !== 'running'));
}

const readPanelDom = (page, spec) => page.evaluate(({ key, tableId, charts, listSel }) => {
	const panel = document.querySelector(`[data-ashlar-panel="${key}"]`);
	const rows = [...document.querySelectorAll(`#${tableId} tbody tr[data-ashlar-table-row-id]`)];
	return {
		activeTab: document.querySelector('#reports-tabs [data-ashlar-tab][data-ashlar-active]')?.getAttribute('href') || '',
		panelHidden: panel ? (panel.hidden || panel.classList.contains('hidden')) : true,
		rowCount: rows.length,
		firstRowHref: rows[0]?.querySelector('a')?.getAttribute('href') || '',
		chartStats: charts.map((sel) => ({ sel, points: document.querySelector(sel + ' [data-ashlar-chart-line]')?.getAttribute('points') || '', labels: document.querySelectorAll(sel + ' [data-ashlar-chart-labels] > li').length })),
		listItems: listSel ? document.querySelectorAll(listSel + ' [data-ashlar-list-body] > li').length : null,
		kpis: Object.fromEntries([...document.querySelectorAll(`#report-${key}-kpis article [data-ashlar-stat-value]`)].map((el) => [el.closest('article').id, [el.getAttribute('data-ashlar-value'), el.textContent.trim()]]))
	};
}, spec);

async function openTab(page, key) {
	await page.click(`#reports-tabs a[href="#reports-tabs:${key}"]`);
	await page.waitForFunction((k) => { const p = document.querySelector(`[data-ashlar-panel="${k}"]`); return p && !p.hidden && !p.classList.contains('hidden'); }, {}, key);
}

async function verifyAllTabsParity(page, label) {
	const { datasets, today } = await readIdb(page);
	const dash = computeDashboardSnapshot(datasets, { today, topCustomersLimit: 8 });
	const rep = computeReportsSnapshot(datasets, { today });
	const byKey = {};
	for (const spec of REPORT_SPECS) {
		await openTab(page, spec.key);
		const d = await readPanelDom(page, spec);
		assert.equal(d.activeTab, `#reports-tabs:${spec.key}`, `${label}: active tab ${spec.key}`);
		assert.equal(d.panelHidden, false, `${label}: panel visible ${spec.key}`);
		assert.equal(d.rowCount, rep.byKey[spec.key].length, `${label}: row count ${spec.key}`);
		for (const c of d.chartStats) {
			assert.ok(c.points.length > 0, `${label}: chart points ${c.sel}`);
			assert.ok(c.labels > 0, `${label}: chart labels ${c.sel}`);
		}
		if (spec.listSel) assert.equal(d.listItems, 5, `${label}: project breakdown items`);
		byKey[spec.key] = d;
	}
	const kpiVal = (key, id) => Number(byKey[key].kpis[id][0]);
	assert.equal(kpiVal('monthly-sales', 'report-monthly-kpi-sales'), dash.kpis.total_order_value);
	assert.equal(byKey['monthly-sales'].kpis['report-monthly-kpi-sales'][1], fmt(dash.kpis.total_order_value, 2));
	assert.equal(kpiVal('monthly-sales', 'report-monthly-kpi-collected'), dash.kpis.collected_funds);
	assert.equal(kpiVal('monthly-sales', 'report-monthly-kpi-outstanding'), dash.kpis.unpaid_receivables);
	assert.equal(kpiVal('customer-sales', 'report-customer-kpi-sales'), dash.kpis.total_order_value);
	assert.equal(kpiVal('product-sales', 'report-product-kpi-revenue'), dash.kpis.sales_subtotal);
	assert.equal(kpiVal('receivables', 'report-receivables-kpi-outstanding'), dash.kpis.unpaid_receivables);
	assert.equal(kpiVal('order-status', 'report-order-status-kpi-sales'), dash.kpis.total_order_value);
	assert.equal(kpiVal('project-status', 'report-project-kpi-budget'), dash.kpis.total_project_budget);
	assert.equal(kpiVal('employee-workload', 'report-employee-kpi-overdue'), dash.kpis.overdue_tasks_count);
	assert.equal(kpiVal('low-stock', 'report-low-stock-kpi-total'), dash.kpis.low_stock_count);
	assert.equal(kpiVal('low-stock', 'report-low-stock-kpi-out'), dash.kpis.out_of_stock_count);
	for (const [key, prefix] of [['customer-sales', '/customers/'], ['product-sales', '/products/'], ['receivables', '/orders/'], ['project-status', '/projects/'], ['employee-workload', '/employees/'], ['low-stock', '/products/']]) {
		assert.ok(byKey[key].firstRowHref.startsWith(prefix), `${label}: link prefix for ${key}`);
	}
	return { dash, rep, datasets };
}

const waitRows = (page, tableId, count) => page.waitForFunction((id, n) => document.querySelectorAll(`#${id} tbody tr[data-ashlar-table-row-id]`).length === n, {}, tableId, count);

const { browser, target } = await launchDemo('phase-10-reports');
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
let jsonFetches = 0;
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_NAME_NOT_RESOLVED')) errors.push('console.error: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('response', (r) => {
	if (new URL(r.url()).pathname.includes('/data/') && r.url().endsWith('.json')) jsonFetches++;
	if (r.url().startsWith(target.url) && r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`);
});

try {
	await page.goto(target.url + 'reports#reports-tabs:low-stock', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await settleReports(page);
	const coldLow = await readPanelDom(page, REPORT_SPECS[7]);
	assert.equal(coldLow.activeTab, '#reports-tabs:low-stock');
	assert.equal(coldLow.panelHidden, false);
	assert.equal(coldLow.rowCount, 16);
	console.log('  [ok] Cold-boot hash deep-link #reports-tabs:low-stock verified');

	const baseline = await verifyAllTabsParity(page, 'baseline');
	console.log('  [ok] All 8 report tabs verified with 1:1 Dashboard parity');

	jsonFetches = 0;
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await settleReports(page);
	assert.equal(jsonFetches, 0, 'Expected 0 data/*.json fetches on reload');
	console.log('  [ok] Reload persistence verified (0 data/*.json fetches)');

	await openTab(page, 'monthly-sales');
	await page.click('[data-ashlar-popover-for="report-monthly-quarter-popover"]');
	await page.click('#report-monthly-quarter-filter input[value="1"]');
	await waitRows(page, 'report-monthly-sales', 3);
	const q1Dom = await readPanelDom(page, REPORT_SPECS[0]);
	assert.equal(Number(q1Dom.kpis['report-monthly-kpi-sales'][0]), summarizeReportSection('monthly-sales', baseline.rep.monthlySales.filter((m) => m.quarter === '1')).kpis.total_sales);
	assert.equal(q1Dom.chartStats[0].labels, 3);
	await page.click('[data-ashlar-panel="monthly-sales"] [data-ashlar-table-clear]');
	await waitRows(page, 'report-monthly-sales', 12);

	await openTab(page, 'low-stock');
	await page.click('[data-ashlar-popover-for="report-low-stock-state-popover"]');
	await page.click('#report-low-stock-state-filter input[value="out_of_stock"]');
	await waitRows(page, 'report-low-stock', 6);
	await page.click('[data-ashlar-panel="low-stock"] [data-ashlar-table-clear]');
	await waitRows(page, 'report-low-stock', 16);

	await openTab(page, 'product-sales');
	await page.waitForFunction(() => document.querySelectorAll('#report-product-category-filter input[data-ashlar-filter-value]').length === 8);
	await page.click('[data-ashlar-popover-for="report-product-category-popover"]');
	await page.click('#report-product-category-filter input[data-ashlar-filter-value="cat-001"]');
	await waitRows(page, 'report-product-sales', baseline.rep.productSales.filter((p) => p.category_id === 'cat-001').length);
	await page.click('[data-ashlar-panel="product-sales"] [data-ashlar-table-clear]');
	await waitRows(page, 'report-product-sales', 85);

	await openTab(page, 'employee-workload');
	await page.waitForFunction(() => document.querySelectorAll('#report-employee-department-filter input[data-ashlar-filter-value]').length >= 6);
	await page.click('[data-ashlar-popover-for="report-employee-department-popover"]');
	await page.click('#report-employee-department-filter input[data-ashlar-filter-value="Engineering"]');
	await waitRows(page, 'report-employee-workload', baseline.rep.employeeWorkload.filter((e) => e.department === 'Engineering').length);
	await page.click('[data-ashlar-panel="employee-workload"] [data-ashlar-table-clear]');
	await waitRows(page, 'report-employee-workload', 12);
	await page.click('#report-employee-workload [data-ashlar-sort-field="full_name"] [data-ashlar-sort-dir="asc"]');
	await settleReports(page);
	assert.ok((await page.$eval('#report-employee-workload tbody tr[data-ashlar-table-row-id]', (tr) => tr.textContent)).includes('Ana Novak'));
	await page.type('#report-employee-workload-search', 'Daniel Richter');
	await waitRows(page, 'report-employee-workload', 1);
	await page.click('[data-ashlar-panel="employee-workload"] [data-ashlar-table-clear]');
	await waitRows(page, 'report-employee-workload', 12);
	console.log('  [ok] Static/dynamic filters, search, sort, and clear-filters verified');

	const prd1Orders = new Set(baseline.datasets.order_items.filter((i) => i.product_id === 'prd-001').map((i) => i.order_id));
	const targetOrder = baseline.rep.receivables.find((r) => !prd1Orders.has(r.id)) || baseline.rep.receivables[0];
	const openTask = baseline.datasets.tasks.find((t) => t.project_id === 'prj-001' && t.status !== 'Completed' && t.assignee_id);
	const basePrd1Rev = baseline.rep.productSales.find((p) => p.id === 'prd-001').revenue;
	await page.evaluate(({ ordId, taskId }) => {
		const send = (entity, id, data) => document.querySelector(`[data-ashlar-data-coordinator="${entity}"]`).dispatchEvent(new CustomEvent('ashlar-data-coordinator:request-update', { bubbles: true, detail: { id, data } }));
		send('orders', ordId, { status: 'Cancelled' });
		send('products', 'prd-001', { sale_price: 99999 });
		send('tasks', taskId, { status: 'Completed' });
	}, { ordId: targetOrder.id, taskId: openTask.id });
	await settleReports(page);

	const after = await verifyAllTabsParity(page, 'post-mutation');
	assert.ok(!after.rep.receivables.some((r) => r.id === targetOrder.id));
	assert.equal(after.rep.productSales.find((p) => p.id === 'prd-001').revenue, basePrd1Rev);
	assert.equal(after.rep.projectStatus.find((p) => p.id === 'prj-001').completed_tasks_count, baseline.rep.projectStatus.find((p) => p.id === 'prj-001').completed_tasks_count + 1);
	assert.equal(after.rep.employeeWorkload.find((e) => e.id === openTask.assignee_id).active_tasks_count, baseline.rep.employeeWorkload.find((e) => e.id === openTask.assignee_id).active_tasks_count - 1);

	await page.click('#main-sidebar a[href="/"]');
	await waitForRoute(page, '/');
	await page.evaluate(async () => { await document.getElementById('meridian-shell')?.meridianDashboard?.settled; });
	assert.equal(await page.$eval('#dashboard-kpi-order-value [data-ashlar-stat-value]', (el) => Number(el.getAttribute('data-ashlar-value'))), after.dash.kpis.total_order_value);
	console.log('  [ok] Cancelled exclusion, Scenario C/E invariance, and live Dashboard parity verified');

	await page.click('#main-sidebar a[href="/reports"]');
	await waitForRoute(page, '/reports');
	await settleReports(page);
	await page.click('#app-header a[href="#reset-demo-modal"]');
	await page.waitForFunction(() => document.getElementById('reset-demo-modal')?.open);
	await page.click('#confirm-reset-demo-btn');
	await page.waitForFunction(() => !document.getElementById('reset-demo-modal')?.open, { timeout: 10000 });
	await waitForDataLayerReady(page);
	await settleReports(page);
	const restored = await verifyAllTabsParity(page, 'post-reset');
	assert.equal(restored.dash.kpis.total_order_value, baseline.dash.kpis.total_order_value);
	assert.equal(restored.rep.receivables.length, baseline.rep.receivables.length);
	assert.equal(restored.rep.productSales.find((p) => p.id === 'prd-001').revenue, basePrd1Rev);
	console.log('  [ok] Demo Reset restored exact baseline across all 8 reports');

	assert.deepEqual(errors, [], 'Unexpected browser errors:\n' + errors.join('\n'));
	console.log('[phase-10-reports] PASS');
} finally {
	await browser.close();
	await target.close();
}
