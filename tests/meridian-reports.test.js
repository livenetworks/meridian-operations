import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VALID_ATTRIBUTES } from '@livenetworks/ashlar/components/debug/src/generated-attributes.js';
import { round2 } from '../models/_shared.js';
import { computeDashboardSnapshot } from '../models/analytics-model.js';
import {
	buildProductSalesReport, buildReceivablesReport, buildProjectPortfolioReport,
	buildEmployeeWorkloadReport, computeReportsSnapshot, queryReportRows, summarizeReportSection
} from '../models/reports-model.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const datasets = Object.fromEntries(['customers', 'product_categories', 'products', 'orders', 'order_items', 'payments', 'employees', 'projects', 'tasks', 'activity_logs'].map((k) => [k, JSON.parse(read('data/' + k + '.json'))]));
const reportsHtml = read('partials/reports/index.html');
const indexHtml = read('index.html');
const reportsModelSrc = read('models/reports-model.js');
const reportsCoordSrc = read('coordinators/reports-coordinator.js');
const analyticsSrc = read('models/analytics-model.js');
const REPORT_KEYS = ['monthly-sales', 'customer-sales', 'product-sales', 'receivables', 'order-status', 'project-status', 'employee-workload', 'low-stock'];

test('Phase 10 reports model maintains 1:1 decimal parity with Dashboard across all 8 reports', () => {
	const today = '2026-12-30';
	const dash = computeDashboardSnapshot(datasets, { today, topCustomersLimit: 8 });
	const rep = computeReportsSnapshot(datasets, { today });
	assert.deepEqual(Object.keys(rep.byKey), REPORT_KEYS);

	const monthly = summarizeReportSection('monthly-sales', rep.monthlySales, { today });
	assert.equal(rep.monthlySales.length, 12);
	assert.equal(monthly.kpis.orders_count, 112);
	assert.equal(monthly.kpis.subtotal, dash.kpis.sales_subtotal);
	assert.equal(monthly.kpis.subtotal, 4467696.23);
	assert.equal(monthly.kpis.tax, 804185.39);
	assert.equal(monthly.kpis.total_sales, dash.kpis.total_order_value);
	assert.equal(monthly.kpis.total_sales, 5271881.62);
	assert.equal(monthly.kpis.collected, dash.kpis.collected_funds);
	assert.equal(monthly.kpis.outstanding, dash.kpis.unpaid_receivables);
	assert.deepEqual(rep.monthlySales.slice(0, 3).map((m) => m.quarter), ['1', '1', '1']);
	assert.deepEqual(rep.monthlySales.slice(9).map((m) => m.quarter), ['4', '4', '4']);

	const customer = summarizeReportSection('customer-sales', rep.customerSales, { today });
	assert.equal(rep.customerSales.length, 32);
	assert.equal(customer.kpis.total_sales, dash.kpis.total_order_value);
	assert.equal(customer.kpis.total_paid, dash.kpis.collected_funds);
	assert.equal(customer.kpis.open_receivables, dash.kpis.unpaid_receivables);
	assert.equal(customer.kpis.active_orders_count, dash.kpis.active_orders_count);

	const product = summarizeReportSection('product-sales', rep.productSales, { today });
	assert.equal(rep.productSales.length, 85);
	assert.equal(product.kpis.products_sold_count, 84);
	assert.equal(product.kpis.total_revenue, dash.kpis.sales_subtotal);
	assert.equal(round2(rep.productSales.reduce((s, p) => s + p.revenue, 0)), dash.kpis.sales_subtotal);

	const rec = summarizeReportSection('receivables', rep.receivables, { today });
	assert.equal(rep.receivables.length, 57);
	assert.equal(rec.kpis.open_orders_count, dash.kpis.open_receivable_orders_count);
	assert.equal(rec.kpis.total_outstanding, dash.kpis.unpaid_receivables);
	const buckets = rep.receivables.reduce((acc, r) => ((acc[r.aging_bucket] = (acc[r.aging_bucket] || 0) + 1), acc), {});
	assert.deepEqual(buckets, { current: 4, '1_30': 3, '31_60': 5, '61_90': 3, '90_plus': 42 });
	assert.ok(rep.receivables.every((r) => !r.is_cancelled && r.status !== 'Cancelled' && r.outstanding_amount > 0));

	const ordStatus = summarizeReportSection('order-status', rep.orderStatus, { today });
	assert.equal(rep.orderStatus.length, 6);
	assert.equal(ordStatus.kpis.orders_total, 120);
	assert.equal(ordStatus.kpis.active_orders_count, 112);
	assert.equal(ordStatus.kpis.cancelled_orders_count, 8);
	assert.equal(ordStatus.kpis.total_sales, dash.kpis.total_order_value);
	assert.equal(ordStatus.kpis.collected_funds, dash.kpis.collected_funds);
	assert.equal(rep.orderStatus.find((s) => s.status === 'Cancelled').outstanding_amount, 0);

	const prj = summarizeReportSection('project-status', rep.projectStatus, { today });
	assert.equal(rep.projectStatus.length, 8);
	assert.equal(prj.kpis.active_projects_count, 3);
	assert.equal(prj.kpis.non_cancelled_budget, dash.kpis.total_project_budget);
	assert.equal(prj.kpis.overdue_projects_count, 1);
	assert.equal(rep.projectStatus.find((p) => p.is_overdue).id, 'prj-002');
	assert.equal(prj.kpis.overdue_tasks_count, dash.kpis.overdue_tasks_count);
	assert.equal(prj.breakdownData.length, 5);
	assert.equal(prj.breakdownData.reduce((s, b) => s + b.projects_count, 0), 8);

	const emp = summarizeReportSection('employee-workload', rep.employeeWorkload, { today });
	const unassignedActive = datasets.tasks.filter((t) => !t.assignee_id && t.status !== 'Completed').length;
	assert.equal(unassignedActive, 1);
	assert.equal(rep.employeeWorkload.length, 12);
	assert.equal(emp.kpis.managed_projects_count, 8);
	assert.equal(emp.kpis.completed_tasks_count, dash.kpis.completed_tasks_count);
	assert.equal(emp.kpis.active_tasks_count, dash.kpis.active_tasks_count - unassignedActive);
	assert.equal(emp.kpis.overdue_tasks_count, dash.kpis.overdue_tasks_count);
	assert.equal(rep.employeeWorkload.find((e) => e.id === 'emp-004').workload_level, 'Overloaded');
	assert.equal(rep.employeeWorkload.find((e) => e.id === 'emp-012').workload_level, 'Idle');

	const low = summarizeReportSection('low-stock', rep.lowStock, { today });
	assert.equal(rep.lowStock.length, 16);
	assert.equal(low.kpis.out_of_stock_count, 6);
	assert.equal(low.kpis.low_stock_only_count, 10);
	assert.ok(rep.lowStock.slice(0, 6).every((p) => p.is_out_of_stock && p.stock_state === 'out_of_stock' && p.stock_qty === 0));
	assert.ok(rep.lowStock.slice(6).every((p) => p.is_low_stock && p.stock_state === 'low_stock' && p.stock_qty > 0));
});

test('Phase 10 reports enforce Cancelled exclusion, Scenario C/E invariance, queryReportRows, and line budgets', () => {
	const today = '2026-12-30';
	const base = computeReportsSnapshot(datasets, { today });

	const repriced = computeReportsSnapshot({ ...datasets, products: datasets.products.map((p) => (p.id === 'prd-001' ? { ...p, sale_price: 99999 } : p)) }, { today });
	assert.equal(repriced.productSales.find((p) => p.id === 'prd-001').revenue, base.productSales.find((p) => p.id === 'prd-001').revenue);
	assert.equal(repriced.productSales.find((p) => p.id === 'prd-001').current_sale_price, 99999);

	const ord1 = datasets.orders.find((o) => o.status !== 'Cancelled' && o.outstanding_amount > 0);
	const cancelledSets = { ...datasets, orders: datasets.orders.map((o) => (o.id === ord1.id ? { ...o, status: 'Cancelled' } : o)) };
	const afterCancel = computeReportsSnapshot(cancelledSets, { today });
	const dashCancel = computeDashboardSnapshot(cancelledSets, { today });
	assert.equal(summarizeReportSection('monthly-sales', afterCancel.monthlySales).kpis.total_sales, dashCancel.kpis.total_order_value);
	assert.equal(summarizeReportSection('customer-sales', afterCancel.customerSales).kpis.total_sales, dashCancel.kpis.total_order_value);
	assert.equal(summarizeReportSection('product-sales', afterCancel.productSales).kpis.total_revenue, dashCancel.kpis.sales_subtotal);
	assert.ok(!afterCancel.receivables.some((r) => r.id === ord1.id));

	const openTask = datasets.tasks.find((t) => t.project_id === 'prj-001' && t.status !== 'Completed' && t.assignee_id);
	const afterTask = computeReportsSnapshot({ ...datasets, tasks: datasets.tasks.map((t) => (t.id === openTask.id ? { ...t, status: 'Completed' } : t)) }, { today });
	assert.equal(afterTask.projectStatus.find((p) => p.id === 'prj-001').completed_tasks_count, base.projectStatus.find((p) => p.id === 'prj-001').completed_tasks_count + 1);
	assert.equal(afterTask.employeeWorkload.find((e) => e.id === openTask.assignee_id).active_tasks_count, base.employeeWorkload.find((e) => e.id === openTask.assignee_id).active_tasks_count - 1);

	const q1 = queryReportRows(base.monthlySales, { filters: { quarter: ['1'] }, sort: { field: 'total_sales', direction: 'desc' } }, ['month', 'quarter']);
	assert.equal(q1.filtered, 3);
	assert.ok(q1.data[0].total_sales >= q1.data[1].total_sales);
	assert.equal(queryReportRows(base.lowStock, { filters: { stock_state: ['out_of_stock'] }, search: 'MRD-' }, ['name', 'sku', 'category_name', 'stock_state']).filtered, 6);
	assert.equal(buildProductSalesReport([], [], [], []).length, 0);
	assert.equal(buildReceivablesReport([], today).length, 0);
	assert.equal(buildProjectPortfolioReport([], [], [], [], today).length, 0);
	assert.equal(buildEmployeeWorkloadReport([], [], [], today).length, 0);

	assert.ok(analyticsSrc.trimEnd().split(/\r?\n/).length <= 130, 'Expected analytics-model.js <= 130 lines');
	assert.ok(reportsModelSrc.trimEnd().split(/\r?\n/).length <= 155, 'Expected reports-model.js <= 155 lines');
	assert.ok(reportsCoordSrc.trimEnd().split(/\r?\n/).length <= 90, 'Expected reports-coordinator.js <= 90 lines');
	assert.doesNotMatch(reportsModelSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), /\b(document|window|indexedDB|localStorage)\./);
});

test('Phase 10 Reports markup enforces VALID_ATTRIBUTES, 8 hash tabs, 4 SVG viewBox plots, and *-for resolution', () => {
	for (const [, attr] of reportsHtml.matchAll(/\b(data-ashlar-[a-z0-9-]+)(?=[\s=>/])/g)) assert.ok(VALID_ATTRIBUTES.has(attr), 'Unknown Ashlar attribute: ' + attr);
	assert.match(reportsHtml, /<section\s+id="reports-tabs"\s+data-ashlar-tabs\s+data-ashlar-tabs-default="monthly-sales">/);
	assert.deepEqual([...reportsHtml.matchAll(/href="#reports-tabs:([a-z-]+)"\s+data-ashlar-tab/g)].map((m) => m[1]), REPORT_KEYS);

	const panels = [...reportsHtml.matchAll(/<section\b[^>]*data-ashlar-panel="([a-z-]+)"[^>]*>/g)];
	assert.deepEqual(panels.map((m) => m[1]), REPORT_KEYS);
	assert.doesNotMatch(panels[0][0], /\bclass="[^"]*\bhidden\b/);
	for (const panel of panels.slice(1)) assert.match(panel[0], /\bclass="[^"]*\bhidden\b/);

	const plots = [...reportsHtml.matchAll(/<svg\b[^>]*data-ashlar-chart-plot[^>]*>/g)].map((m) => m[0]);
	assert.equal(plots.length, 4);
	for (const plot of plots) assert.match(plot, /\bviewBox="\d+\s+\d+\s+\d+\s+\d+"/);

	const idList = [...reportsHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
	const localIds = new Set(idList);
	assert.equal(idList.length, localIds.size, 'Duplicate id found in partials/reports/index.html');
	for (const m of reportsHtml.matchAll(/\bdata-ashlar-[a-z0-9-]+-for="([^"]+)"/g)) assert.ok(localIds.has(m[1]), `Unresolved ${m[0]}`);
	for (const key of REPORT_KEYS) {
		assert.match(reportsHtml, new RegExp(`id="report-${key}-source"[^>]*data-ashlar-search[^>]*data-ashlar-hash="report-${key}-search"`));
		assert.match(reportsHtml, new RegExp(`id="report-${key}-filter"[^>]*hidden`));
		assert.match(reportsHtml, new RegExp(`id="report-${key}"[^>]*data-ashlar-table-source="report-${key}-source"`));
	}
	assert.match(reportsHtml, /id="report-project-status-breakdown"[^>]*data-ashlar-list-source="report-project-status-breakdown"/);
	assert.match(indexHtml, /<script\s+type="module"\s+src="coordinators\/reports-coordinator\.js"><\/script>/);
	assert.match(indexHtml, /<div\b[^>]*\bid="meridian-shell"[^>]*\bdata-meridian-reports\b/);
});

test('Phase 10 reports-coordinator follows §9.5 contract with no anti-Ashlar hacks', () => {
	assert.match(reportsCoordSrc, /§9\.5/);
	for (const pat of [/\bregisterComponent\s*\(/, /\bdefineAttrs\s*\(/, /\battrSpec\s*\(/, /\.prototype\.destroy\s*=\s*function\b/]) assert.match(reportsCoordSrc, pat);
	const code = reportsCoordSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
	assert.doesNotMatch(code, /\bdocument\.|\.createElement\s*\(|\.innerHTML\s*=|\.insertAdjacentHTML\s*\(|window\.Meridian/);
	assert.doesNotMatch(code, /\.ashlarDataStore\.(?:create|update|delete|clearAll)\s*\(/);
	for (const evt of ['ashlar-search:change', 'ashlar-filter:change', 'ashlar-router:navigated', 'ashlar-chart:set-data', 'ashlar-list:set-data', 'ashlar-table:set-data', 'ashlar-table:rows-rendered']) {
		assert.ok(reportsCoordSrc.includes(evt), 'Missing expected event ' + evt);
	}
});
