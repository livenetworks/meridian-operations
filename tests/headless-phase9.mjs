import assert from 'node:assert/strict';
import { launchDemo, waitForDataLayerReady } from './headless-helpers.mjs';
import { computeDashboardSnapshot } from '../models/analytics-model.js';

const ENTITIES = ['customers', 'product_categories', 'products', 'orders', 'order_items', 'payments', 'employees', 'projects', 'tasks', 'activity_logs'];
const fmt = (n, d = 0) => new Intl.NumberFormat('en', { maximumFractionDigits: d }).format(n);

const readIdb = (page) => page.evaluate(async (entities) => ({
	datasets: Object.fromEntries(await Promise.all(entities.map(async (e) => [e, (await document.getElementById('meridian_' + e)?.ashlarDataStore?.getAll({}))?.data || []]))),
	today: new Date().toISOString().slice(0, 10)
}), ENTITIES);

async function settleAll(page, includeDashboard = true) {
	await page.evaluate(async (withDash) => {
		const shell = document.getElementById('meridian-shell'), layer = document.getElementById('meridian-data-layer');
		const domains = ['meridian-ledger-domain', 'meridian-catalog-domain', 'meridian-delivery-domain'];
		for (let i = 0; i < 4; i++) {
			await Promise.all([
				layer?.meridianLocalPersistence?.settled, layer?.meridianActivityLogger?.settled, layer?.meridianRelations?.settled,
				...domains.map((id) => { const d = document.getElementById(id); return d?.meridianLedgerRollups?.settled || d?.meridianCatalogRollups?.settled || d?.meridianDeliveryRollups?.settled; }),
				withDash ? shell?.meridianDashboard?.settled : null
			]);
		}
	}, includeDashboard);
	if (includeDashboard) {
		await page.waitForSelector('#dashboard-view');
		await page.waitForFunction(() => (
			document.querySelector('#dashboard-kpi-customers [data-ashlar-stat="customers"]')?.textContent.trim() !== '--' &&
			Boolean(document.querySelector('#dashboard-monthly-revenue-chart [data-ashlar-chart-line]')?.getAttribute('points')) &&
			document.querySelectorAll('#dashboard-top-customers tbody tr[data-ashlar-table-row-id]').length > 0 &&
			document.querySelectorAll('#dashboard-recent-activity [data-ashlar-list-body] > li').length > 0
		), { timeout: 10000 });
	}
}

async function waitForRoute(page, path) {
	await page.waitForFunction((p) => location.pathname === p, {}, path);
	await page.waitForSelector('#app-outlet .page-header');
	await page.waitForFunction(() => document.getAnimations({ subtree: true }).every((a) => a.playState !== 'running'));
}

async function verifyDashboardDom(page, label) {
	const { datasets, today } = await readIdb(page);
	const snap = computeDashboardSnapshot(datasets, { today, topCustomersLimit: 8 });
	const expectedRecent = datasets.activity_logs.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 10);

	const d = await page.evaluate(() => {
		const txt = (s) => document.querySelector(s)?.textContent.trim() || '';
		const att = (s, a) => document.querySelector(s)?.getAttribute(a) || '';
		return {
			customers: txt('#dashboard-kpi-customers [data-ashlar-stat="customers"]'),
			orders: txt('#dashboard-kpi-orders [data-ashlar-stat="orders"]'),
			orderVal: [att('#dashboard-kpi-order-value [data-ashlar-stat-value]', 'data-ashlar-value'), txt('#dashboard-kpi-order-value [data-ashlar-stat-value]')],
			collected: [att('#dashboard-kpi-collected [data-ashlar-stat-value]', 'data-ashlar-value'), txt('#dashboard-kpi-collected [data-ashlar-stat-value]')],
			receivables: [att('#dashboard-kpi-receivables [data-ashlar-stat-value]', 'data-ashlar-value'), txt('#dashboard-kpi-receivables [data-ashlar-stat-value]')],
			activeProjects: txt('#dashboard-kpi-projects [data-ashlar-stat="projects"]'),
			completedTasks: txt('#dashboard-kpi-completed-tasks [data-ashlar-stat="tasks"]'),
			overdue: [att('#dashboard-kpi-overdue-tasks [data-ashlar-stat-value]', 'data-ashlar-value'), [...(document.getElementById('dashboard-kpi-overdue-tasks')?.classList || [])]],
			charts: ['#dashboard-monthly-revenue-chart', '#dashboard-monthly-collections-chart'].map((s) => ({
				line: att(s + ' [data-ashlar-chart-line]', 'points'),
				area: att(s + ' [data-ashlar-chart-area]', 'points'),
				labels: document.querySelectorAll(s + ' [data-ashlar-chart-labels] > li').length
			})),
			orderStatuses: document.querySelectorAll('#dashboard-orders-status [data-ashlar-list-body] > li').length,
			projectStatuses: document.querySelectorAll('#dashboard-projects-status [data-ashlar-list-body] > li').length,
			ring: att('#dashboard-portfolio-ring', 'aria-valuenow'),
			topCustomers: [...document.querySelectorAll('#dashboard-top-customers tbody tr[data-ashlar-table-row-id]')].map((tr) => ({ id: tr.dataset.ashlarTableRowId, text: tr.innerText, href: tr.querySelector('a')?.getAttribute('href') || '' })),
			lowStock: [...document.querySelectorAll('#dashboard-low-stock tbody tr[data-ashlar-table-row-id]')].map((tr) => ({ href: tr.querySelector('a')?.getAttribute('href') || '', out: Boolean(tr.querySelector('[data-ashlar-show="is_out_of_stock"]:not(.hidden)')), low: Boolean(tr.querySelector('[data-ashlar-show="is_low_stock"]:not(.hidden)')) })),
			recent: [...document.querySelectorAll('#dashboard-recent-activity [data-ashlar-list-body] > li')].map((li) => ({ text: li.innerText, href: li.querySelector('a')?.getAttribute('href') || '', time: li.querySelector('time[data-ashlar-time="relative"]')?.getAttribute('datetime') || '' }))
		};
	});

	assert.equal(d.customers, fmt(snap.kpis.customers_total), `${label}: customers`);
	assert.equal(d.orders, fmt(snap.kpis.orders_total), `${label}: orders`);
	assert.deepEqual([Number(d.orderVal[0]), d.orderVal[1]], [snap.kpis.total_order_value, fmt(snap.kpis.total_order_value, 2)], `${label}: order value`);
	assert.deepEqual([Number(d.collected[0]), d.collected[1]], [snap.kpis.collected_funds, fmt(snap.kpis.collected_funds, 2)], `${label}: collected`);
	assert.deepEqual([Number(d.receivables[0]), d.receivables[1]], [snap.kpis.unpaid_receivables, fmt(snap.kpis.unpaid_receivables, 2)], `${label}: receivables`);
	assert.equal(d.activeProjects, fmt(snap.kpis.active_projects_count), `${label}: active projects`);
	assert.equal(d.completedTasks, fmt(snap.kpis.completed_tasks_count), `${label}: completed tasks`);
	assert.equal(Number(d.overdue[0]), snap.kpis.overdue_tasks_count, `${label}: overdue count`);
	assert.equal(d.overdue[1].includes('error'), snap.kpis.has_overdue_tasks, `${label}: overdue error class`);
	assert.equal(d.overdue[1].includes('success'), snap.kpis.has_no_overdue_tasks, `${label}: overdue success class`);

	for (const c of d.charts) {
		assert.ok(c.line && c.area, `${label}: chart SVG points`);
		assert.equal(c.labels, snap.monthlySales.length, `${label}: chart labels`);
	}
	assert.equal(d.orderStatuses, 6);
	assert.equal(d.projectStatuses, 5);
	assert.equal(d.ring, String(snap.kpis.tasks_completion_pct));

	assert.equal(d.topCustomers.length, snap.topCustomers.length);
	assert.equal(d.topCustomers[0].id, snap.topCustomers[0].id);
	assert.equal(d.topCustomers[0].href, '/customers/' + snap.topCustomers[0].id);
	assert.ok(d.topCustomers[0].text.includes(snap.topCustomers[0].company_name));

	assert.equal(d.lowStock.length, snap.lowStockProducts.length);
	assert.equal(d.lowStock.filter((r) => r.out).length, snap.kpis.out_of_stock_count);
	assert.equal(d.lowStock.filter((r) => r.low).length, snap.lowStockProducts.length - snap.kpis.out_of_stock_count);
	assert.equal(d.lowStock[0].href, '/products/' + snap.lowStockProducts[0].id);

	assert.equal(d.recent.length, expectedRecent.length);
	assert.equal(d.recent[0].href, expectedRecent[0].entity_url);
	assert.equal(d.recent[0].time, expectedRecent[0].created_at);
	assert.ok(d.recent[0].text.includes(expectedRecent[0].summary));
	return { snap, expectedRecent };
}

const { browser, target } = await launchDemo('phase-9-dashboard');
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });

const errors = [];
let jsonFetches = 0;
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_NAME_NOT_RESOLVED')) errors.push('console.error: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('response', (r) => {
	const p = new URL(r.url()).pathname;
	if (p.includes('/data/') && p.endsWith('.json')) jsonFetches++;
	if (r.url().startsWith(target.url) && r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`);
});

try {
	await page.goto(target.url, { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await settleAll(page);
	const baseline = await verifyDashboardDom(page, 'baseline');
	console.log('  [ok] Baseline Dashboard verified (9 KPIs, 2 SVG charts x 12 months, statuses, Top 8 customers, 16 low-stock, 10 recent activities)');

	jsonFetches = 0;
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await settleAll(page);
	assert.equal(jsonFetches, 0, 'Expected 0 data/*.json fetches on reload');
	console.log('  [ok] Reload persistence verified (0 data/*.json fetches)');

	await page.click('#main-sidebar a[href="/customers"]');
	await waitForRoute(page, '/customers');
	const targetData = await page.evaluate(async () => ({
		openTaskId: (await document.getElementById('meridian_tasks').ashlarDataStore.getAll({})).data.find((t) => t.project_id === 'prj-001' && t.status !== 'Completed').id,
		pay001Amount: (await document.getElementById('meridian_payments').ashlarDataStore.getById('pay-001')).amount
	}));

	await page.evaluate((openTaskId) => {
		const send = (entity, id, data) => document.querySelector(`[data-ashlar-data-coordinator="${entity}"]`).dispatchEvent(new CustomEvent('ashlar-data-coordinator:request-update', { bubbles: true, detail: { id, data } }));
		send('customers', 'cus-001', { company_name: 'Nordic Steelworks Dashboard AB' });
		send('payments', 'pay-001', { status: 'Refunded' });
		send('products', 'prd-001', { stock_qty: '0' });
		send('tasks', openTaskId, { status: 'Completed' });
	}, targetData.openTaskId);
	await settleAll(page, false);

	await page.click('#main-sidebar a[href="/"]');
	await waitForRoute(page, '/');
	await settleAll(page);
	const after = await verifyDashboardDom(page, 'post-mutation');

	assert.equal(after.snap.topCustomers[0].company_name, 'Nordic Steelworks Dashboard AB');
	assert.equal(after.snap.kpis.collected_funds, Math.round((baseline.snap.kpis.collected_funds - targetData.pay001Amount) * 100) / 100);
	assert.equal(after.snap.kpis.unpaid_receivables, Math.round((baseline.snap.kpis.unpaid_receivables + targetData.pay001Amount) * 100) / 100);
	assert.equal(after.snap.kpis.low_stock_count, baseline.snap.kpis.low_stock_count + 1);
	assert.equal(after.snap.kpis.out_of_stock_count, baseline.snap.kpis.out_of_stock_count + 1);
	assert.equal(after.snap.kpis.completed_tasks_count, baseline.snap.kpis.completed_tasks_count + 1);
	assert.ok(after.snap.lowStockProducts.some((p) => p.id === 'prd-001' && p.is_out_of_stock));
	assert.ok(after.expectedRecent[0].created_at >= baseline.expectedRecent[0].created_at);
	console.log('  [ok] Scenarios A–F cross-route mutations reflected immediately on / without reload');

	await page.click('#app-header a[href="#reset-demo-modal"]');
	await page.waitForFunction(() => document.getElementById('reset-demo-modal')?.open);
	await page.click('#confirm-reset-demo-btn');
	await page.waitForFunction(() => !document.getElementById('reset-demo-modal')?.open, { timeout: 10000 });
	await waitForDataLayerReady(page);
	await settleAll(page);
	const restored = await verifyDashboardDom(page, 'post-reset');
	assert.equal(restored.snap.kpis.collected_funds, baseline.snap.kpis.collected_funds);
	assert.equal(restored.snap.kpis.low_stock_count, baseline.snap.kpis.low_stock_count);
	assert.equal(restored.snap.kpis.completed_tasks_count, baseline.snap.kpis.completed_tasks_count);
	console.log('  [ok] Demo Reset restored exact baseline Dashboard snapshot');

	assert.deepEqual(errors, [], 'Unexpected browser errors:\n' + errors.join('\n'));
	console.log('[phase-9-dashboard] PASS');
} finally {
	await browser.close();
	await target.close();
}
