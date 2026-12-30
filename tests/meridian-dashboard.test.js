import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VALID_ATTRIBUTES } from '@livenetworks/ashlar/components/debug/src/generated-attributes.js';
import { round2, entityRouteUrl } from '../models/_shared.js';
import {
	resolveOrdersLedger,
	buildMonthlySalesReport,
	buildCustomerSalesReport,
	buildOrderStatusBreakdown,
	buildProjectStatusBreakdown,
	buildLowStockReport,
	computeDashboardSnapshot
} from '../models/analytics-model.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const loadJson = (n) => JSON.parse(read('data/' + n + '.json'));
const datasets = Object.fromEntries(['customers', 'product_categories', 'products', 'orders', 'order_items', 'payments', 'employees', 'projects', 'tasks', 'activity_logs'].map((k) => [k, loadJson(k)]));
const dashboardHtml = read('partials/dashboard/index.html');
const indexHtml = read('index.html');
const relationsSrc = read('coordinators/relations-coordinator.js');
const dashboardCoordSrc = read('coordinators/dashboard-coordinator.js');
const analyticsSrc = read('models/analytics-model.js');

test('Phase 9 analytics model computes exact KPIs, excludes Cancelled orders, and keeps 1:1 parity', () => {
	const today = '2026-12-30';
	const snap = computeDashboardSnapshot(datasets, { today, topCustomersLimit: 8 });
	const expected = {
		customers_total: 32, customers_active: 27, customers_suspended: 2,
		orders_total: 120, active_orders_count: 112, cancelled_orders_count: 8,
		total_order_value: 5271881.62, sales_subtotal: 4467696.23,
		collected_funds: 2931728.52, unpaid_receivables: 2340153.10,
		active_projects_count: 3, completed_tasks_count: 33, overdue_tasks_count: 5,
		has_overdue_tasks: true, has_no_overdue_tasks: false,
		low_stock_count: 16, out_of_stock_count: 6
	};
	for (const [k, v] of Object.entries(expected)) assert.equal(snap.kpis[k], v, k);

	assert.equal(snap.monthlySales.length, 12);
	assert.equal(round2(snap.monthlySales.reduce((s, m) => s + m.total_sales, 0)), snap.kpis.total_order_value);
	assert.equal(round2(snap.monthlySales.reduce((s, m) => s + m.collected, 0)), snap.kpis.collected_funds);
	assert.equal(round2(snap.monthlySales.reduce((s, m) => s + m.subtotal, 0)), snap.kpis.sales_subtotal);
	assert.equal(round2(snap.customerSales.reduce((s, c) => s + c.total_ordered, 0)), snap.kpis.total_order_value);
	assert.equal(round2(snap.customerSales.reduce((s, c) => s + c.open_receivables, 0)), snap.kpis.unpaid_receivables);
	assert.equal(snap.topCustomers.length, 8);
	assert.equal(snap.topCustomers[0].rank, 1);
	assert.ok(snap.topCustomers[0].total_ordered >= snap.topCustomers[1].total_ordered);

	assert.deepEqual(snap.ordersByStatus.map((r) => r.status), ['Draft', 'Pending', 'Approved', 'Processing', 'Completed', 'Cancelled']);
	assert.equal(snap.ordersByStatus.reduce((s, r) => s + r.orders_count, 0), 120);
	assert.equal(snap.ordersByStatus.find((r) => r.status === 'Cancelled').outstanding_amount, 0);
	assert.deepEqual(snap.projectsByStatus.map((r) => r.status), ['Planning', 'Active', 'On Hold', 'Completed', 'Cancelled']);
	assert.equal(snap.projectsByStatus.reduce((s, r) => s + r.projects_count, 0), 8);

	assert.equal(snap.lowStockProducts.length, 16);
	assert.ok(snap.lowStockProducts.slice(0, 6).every((p) => p.is_out_of_stock && p.stock_qty === 0));
	assert.ok(snap.lowStockProducts.slice(6).every((p) => p.is_low_stock && p.stock_qty > 0));

	const future = computeDashboardSnapshot(datasets, { today: '2025-01-01' });
	assert.equal(future.kpis.overdue_tasks_count, 0);
	assert.equal(future.kpis.has_overdue_tasks, false);
	assert.equal(future.kpis.has_no_overdue_tasks, true);

	const fallback = resolveOrdersLedger({ orders: datasets.orders, orderItems: null, payments: null, customers: datasets.customers });
	assert.equal(round2(buildMonthlySalesReport(fallback).reduce((s, m) => s + m.total_sales, 0)), snap.kpis.total_order_value);
	assert.equal(round2(buildCustomerSalesReport(datasets.customers, fallback).reduce((s, c) => s + c.total_ordered, 0)), snap.kpis.total_order_value);
	assert.equal(buildOrderStatusBreakdown(fallback).length, 6);
	assert.equal(buildProjectStatusBreakdown(datasets.projects, null, today).length, 5);
	assert.equal(buildLowStockReport(datasets.products, datasets.product_categories).length, 16);

	assert.ok(analyticsSrc.trimEnd().split(/\r?\n/).length <= 130, 'Expected lean analytics-model.js <= 130 lines');
	assert.doesNotMatch(analyticsSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), /\b(document|window|indexedDB|localStorage)\./);
});

test('Phase 9 activity_logs carry entity_url and share entityRouteUrl with relations-coordinator', () => {
	assert.equal(datasets.activity_logs.length, 150);
	assert.ok(datasets.activity_logs.every((l) => typeof l.entity_url === 'string' && l.entity_url.startsWith('/')));
	assert.equal(entityRouteUrl('customers', null, 'cus-001'), '/customers/cus-001');
	assert.equal(entityRouteUrl('tasks', { project_id: 'prj-001' }, 'tsk-001'), '/projects/prj-001');
	assert.equal(entityRouteUrl('order_items', { order_id: 'ord-001' }, 'itm-001'), '/orders/ord-001');
	assert.equal(entityRouteUrl('product_categories', null, 'cat-001'), '/products#products-tabs:categories');
	assert.match(relationsSrc, /\bentityRouteUrl\b/);
	assert.match(relationsSrc, /\bACTION_TONE\b/);
	for (const k of ['actor_name', 'action_tone', 'entity_url']) assert.match(relationsSrc, new RegExp(k + '\\s*:'));
});

test('Phase 9 Dashboard markup enforces single-owner KPIs, chart viewBox, native activity source, and VALID_ATTRIBUTES', () => {
	for (const [, attr] of dashboardHtml.matchAll(/\b(data-ashlar-[a-z0-9-]+)(?=[\s=>/])/g)) {
		assert.ok(VALID_ATTRIBUTES.has(attr), 'Unknown Ashlar attribute: ' + attr);
	}
	assert.equal([...dashboardHtml.matchAll(/<article\b[^>]*data-ashlar-stat-card\b/g)].length, 8);
	const statTags = [...dashboardHtml.matchAll(/<[^>]*\bdata-ashlar-stat="[^"]+"[^>]*>/g)].map((m) => m[0]);
	assert.equal(statTags.length, 4);
	for (const tag of statTags) assert.doesNotMatch(tag, /\bdata-ashlar-(attr|field)=/);

	const overdueArticle = dashboardHtml.match(/<article\b[^>]*\bid="dashboard-kpi-overdue-tasks"[^>]*>/)[0];
	assert.doesNotMatch(overdueArticle, /\bclass="[^"]*\bwarning\b/);
	assert.match(overdueArticle, /data-ashlar-class="success:has_no_overdue_tasks,error:has_overdue_tasks"/);

	assert.deepEqual([...dashboardHtml.matchAll(/<figure\b[^>]*data-ashlar-chart="([^"]+)"[^>]*>/g)].map((m) => m[1]), ['dashboard-monthly-revenue', 'dashboard-monthly-collections']);
	const plots = [...dashboardHtml.matchAll(/<svg\b[^>]*data-ashlar-chart-plot[^>]*>/g)].map((m) => m[0]);
	assert.equal(plots.length, 2);
	for (const plot of plots) assert.match(plot, /\bviewBox="\d+\s+\d+\s+\d+\s+\d+"/);

	assert.match(dashboardHtml, /id="dashboard-portfolio-ring"[^>]*data-ashlar-attr="data-ashlar-circular-progress:tasks_completion_pct"/);
	assert.match(dashboardHtml, /id="dashboard-orders-status"[^>]*data-ashlar-list-source="dashboard-order-status"/);
	assert.match(dashboardHtml, /id="dashboard-projects-status"[^>]*data-ashlar-list-source="dashboard-project-status"/);
	assert.match(dashboardHtml, /id="dashboard-top-customers"[^>]*data-ashlar-table-source="dashboard-top-customers"/);
	assert.match(dashboardHtml, /id="dashboard-low-stock"[^>]*data-ashlar-table-source="dashboard-low-stock"/);
	assert.match(dashboardHtml, /id="dashboard-recent-activity"[^>]*data-ashlar-list-source="activity_logs"/);
	assert.match(dashboardHtml, /data-ashlar-time="relative"/);
	assert.doesNotMatch(dashboardHtml, /data-meridian-dashboard-view|dashboard-top-customers-empty-filtered|stock_bar_tone|portfolio_progress_pct/);

	const actCoord = indexHtml.match(/<ul\b[^>]*\bid="activity_logs-coordinator"[^>]*>/)[0];
	assert.doesNotMatch(actCoord, /data-ashlar-(search|filter|sort)\b/);
	assert.match(indexHtml, /<script\s+type="module"\s+src="coordinators\/dashboard-coordinator\.js"><\/script>/);
	assert.match(indexHtml, /<div\b[^>]*\bid="meridian-shell"[^>]*\bdata-meridian-dashboard\b/);
});

test('Phase 9 dashboard-coordinator is lean and follows §9.5 contract with no anti-Ashlar hacks', () => {
	const lines = dashboardCoordSrc.trimEnd().split(/\r?\n/).length;
	assert.ok(lines <= 70, 'Expected lean dashboard-coordinator.js <= 70 lines, got ' + lines);
	assert.match(dashboardCoordSrc, /§9\.5/);
	for (const pat of [/\bregisterComponent\s*\(/, /\bdefineAttrs\s*\(/, /\battrSpec\s*\(/, /\.prototype\.destroy\s*=\s*function\b/]) assert.match(dashboardCoordSrc, pat);

	const code = dashboardCoordSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
	assert.doesNotMatch(code, /\bdocument\.|\.createElement\s*\(|\.innerHTML\s*=|\.insertAdjacentHTML\s*\(|window\.Meridian|ashlar-stat:set-count|meridian-dashboard:view-ready/);
	assert.doesNotMatch(code, /\.ashlarDataStore\.(?:create|update|delete|clearAll)\s*\(/);
	for (const evt of ['ashlar-router:navigated', 'ashlar-chart:set-data', 'ashlar-list:set-data', 'ashlar-table:set-data', 'ashlar-table:rows-rendered']) {
		assert.ok(dashboardCoordSrc.includes(evt), 'Missing expected event ' + evt);
	}
});
