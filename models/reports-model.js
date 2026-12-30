/**
 * Meridian Operations — Pure Reports & Query Model
 * Builds all 8 Phase 10 reports from shared analytics-model.js primitives,
 * plus in-memory filter/search/sort and section KPI/chart summaries.
 * Zero DOM, Ashlar, IndexedDB, localStorage, or UI display text dependencies.
 */
import { round2, int0, pct, sumBy, sumInt, liveRecords, todayIso, barTone, groupBy } from './_shared.js';
import { CUSTOMER_TONE, ORDER_TONE, PAY_STATUS_TONE, computeLineTotal } from './ledger-model.js';
import { PRODUCT_TONE, computeStockState } from './catalog-model.js';
import { EMP_TONE, WORKLOAD_TONE, WORKLOAD_BAR_TONE, PROJECT_TONE, PRIORITY_TONE, isTaskOverdue, isProjectOverdue, calculateProjectProgress, calculateEmployeeWorkload, computeProjectProgressTone, computeProjectDelayRisk } from './delivery-model.js';
import { resolveOrdersLedger, buildMonthlySalesReport, buildCustomerSalesReport, buildOrderStatusBreakdown, buildProjectStatusBreakdown, buildLowStockReport } from './analytics-model.js';

const MS_PER_DAY = 86400000;
const parseUtcDate = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) ? Date.parse(iso + 'T00:00:00Z') : NaN);
const byId = (list) => new Map(liveRecords(list).map((r) => [r.id, r]));

export function buildProductSalesReport(products = [], categories = [], orderItems = [], ledgerOrders = []) {
	const catById = byId(categories), activeIds = new Set((ledgerOrders || []).filter((o) => o && !o.is_cancelled).map((o) => o.id));
	const activeItems = liveRecords(orderItems).filter((i) => activeIds.has(i.order_id)).map((i) => ({ ...i, line_total: computeLineTotal(i.quantity, i.unit_price, i.discount_pct) }));
	const byProduct = groupBy(activeItems, (i) => i.product_id), totalRevenue = sumBy(activeItems, (i) => i.line_total);
	return liveRecords(products).map((prd) => {
		const items = byProduct.get(prd.id) || [], units_sold = sumInt(items, (i) => i.quantity), revenue = sumBy(items, (i) => i.line_total);
		const stock_qty = int0(prd.stock_qty), st = computeStockState(stock_qty, int0(prd.min_stock_qty));
		return {
			id: prd.id, name: prd.name || '', sku: prd.sku || '', category_id: prd.category_id || '', category_name: catById.get(prd.category_id)?.name || '',
			status: prd.status || 'Active', status_tone: PRODUCT_TONE[prd.status] || 'neutral', units_sold, revenue,
			avg_selling_price: units_sold > 0 ? round2(revenue / units_sold) : 0, current_sale_price: round2(prd.sale_price), stock_qty,
			is_in_stock: st === 'in_stock', is_low_stock: st === 'low_stock', is_out_of_stock: st === 'out_of_stock',
			revenue_share_pct: Math.min(100, pct(revenue, totalRevenue))
		};
	}).sort((a, b) => (b.revenue - a.revenue) || (b.units_sold - a.units_sold) || String(a.name).localeCompare(String(b.name)));
}

export function buildReceivablesReport(ledgerOrders = [], today = todayIso()) {
	const todayMs = parseUtcDate(today);
	return (ledgerOrders || []).filter((o) => o && !o.is_cancelled && Number(o.outstanding_amount) > 0).map((o) => {
		const dueMs = parseUtcDate(o.expected_delivery_at);
		const overdue_days = Number.isFinite(todayMs) && Number.isFinite(dueMs) && dueMs < todayMs ? Math.round((todayMs - dueMs) / MS_PER_DAY) : 0;
		const aging_bucket = overdue_days <= 0 ? 'current' : overdue_days <= 30 ? '1_30' : overdue_days <= 60 ? '31_60' : overdue_days <= 90 ? '61_90' : '90_plus';
		return {
			...o, overdue_days, is_overdue: overdue_days > 0, aging_bucket,
			age_current: aging_bucket === 'current', age_1_30: aging_bucket === '1_30', age_31_60: aging_bucket === '31_60', age_61_90: aging_bucket === '61_90', age_90_plus: aging_bucket === '90_plus',
			status_tone: ORDER_TONE[o.status] || 'neutral', customer_status_tone: CUSTOMER_TONE[o.customer_status] || 'neutral',
			payment_status_tone: PAY_STATUS_TONE[o.payment_status] || 'error', collection_pct: Math.min(100, pct(o.paid_amount, o.total))
		};
	}).sort((a, b) => (b.outstanding_amount - a.outstanding_amount) || (b.overdue_days - a.overdue_days) || String(a.order_number).localeCompare(String(b.order_number)));
}

export function buildProjectPortfolioReport(projects = [], tasks = [], customers = [], employees = [], today = todayIso()) {
	const cusById = byId(customers), empById = byId(employees);
	const tasksByPrj = groupBy(liveRecords(tasks).map((t) => ({ ...t, is_overdue: isTaskOverdue(t, today) })), (t) => t.project_id);
	return liveRecords(projects).map((prj) => {
		const merged = { ...prj, ...calculateProjectProgress(tasksByPrj.get(prj.id) || []) };
		const is_overdue = isProjectOverdue(merged, today), delay_risk = computeProjectDelayRisk(merged, today);
		return {
			...merged, budget: round2(prj.budget), customer_name: cusById.get(prj.customer_id)?.company_name || '', manager_name: empById.get(prj.manager_id)?.full_name || '',
			status_tone: PROJECT_TONE[prj.status] || 'neutral', priority_tone: PRIORITY_TONE[prj.priority] || 'neutral', is_overdue, delay_risk,
			risk_overdue: delay_risk === 'overdue', risk_at_risk: delay_risk === 'at_risk', risk_on_track: delay_risk === 'on_track', risk_closed: delay_risk === 'closed',
			progress_tone: barTone(computeProjectProgressTone(merged, today))
		};
	}).sort((a, b) => (Number(b.is_overdue) - Number(a.is_overdue)) || (b.overdue_tasks_count - a.overdue_tasks_count) || (b.budget - a.budget) || String(a.name).localeCompare(String(b.name)));
}

export function buildEmployeeWorkloadReport(employees = [], projects = [], tasks = [], today = todayIso()) {
	const cleanProjects = liveRecords(projects), managedCounts = new Map();
	for (const prj of cleanProjects) if (prj.manager_id) managedCounts.set(prj.manager_id, (managedCounts.get(prj.manager_id) || 0) + 1);
	const tasksByAssignee = groupBy(liveRecords(tasks).filter((t) => t.assignee_id).map((t) => ({ ...t, is_overdue: isTaskOverdue(t, today) })), (t) => t.assignee_id);
	return liveRecords(employees).map((emp) => {
		const w = calculateEmployeeWorkload(emp.id, tasksByAssignee.get(emp.id) || [], cleanProjects);
		return {
			id: emp.id, full_name: emp.full_name || '', position: emp.position || '', department: emp.department || '',
			status: emp.status || 'Active', status_tone: EMP_TONE[emp.status] || 'neutral', managed_projects_count: managedCounts.get(emp.id) || 0, ...w,
			workload_tone: WORKLOAD_TONE[w.workload_level] || 'neutral', workload_bar_tone: WORKLOAD_BAR_TONE[w.workload_level] || '', has_overdue_tasks: w.overdue_tasks_count > 0
		};
	}).sort((a, b) => (b.active_tasks_count - a.active_tasks_count) || (b.overdue_tasks_count - a.overdue_tasks_count) || (b.managed_projects_count - a.managed_projects_count) || String(a.full_name).localeCompare(String(b.full_name)));
}

export function computeReportsSnapshot(datasets = {}, { today = todayIso() } = {}) {
	const customers = liveRecords(datasets.customers), products = liveRecords(datasets.products), categories = liveRecords(datasets.product_categories);
	const employees = liveRecords(datasets.employees), projects = liveRecords(datasets.projects), tasks = liveRecords(datasets.tasks);
	const orders = resolveOrdersLedger({ orders: datasets.orders, orderItems: Array.isArray(datasets.order_items) ? datasets.order_items : null, payments: Array.isArray(datasets.payments) ? datasets.payments : null, customers });
	const monthlySales = buildMonthlySalesReport(orders), customerSales = buildCustomerSalesReport(customers, orders);
	const productSales = buildProductSalesReport(products, categories, liveRecords(datasets.order_items), orders);
	const receivables = buildReceivablesReport(orders, today), orderStatus = buildOrderStatusBreakdown(orders);
	const projectStatus = buildProjectPortfolioReport(projects, tasks, customers, employees, today);
	const employeeWorkload = buildEmployeeWorkloadReport(employees, projects, tasks, today), lowStock = buildLowStockReport(products, categories);
	return { monthlySales, customerSales, productSales, receivables, orderStatus, projectStatus, employeeWorkload, lowStock, byKey: { 'monthly-sales': monthlySales, 'customer-sales': customerSales, 'product-sales': productSales, receivables, 'order-status': orderStatus, 'project-status': projectStatus, 'employee-workload': employeeWorkload, 'low-stock': lowStock } };
}

export function queryReportRows(rows = [], { filters = {}, search = '', sort = null } = {}, searchFields = [], collator = null) {
	const list = Array.isArray(rows) ? rows : [];
	const entries = Object.entries(filters || {}).filter(([, vals]) => Array.isArray(vals) && vals.length > 0).map(([k, vals]) => [k, new Set(vals.map((v) => String(v).toLowerCase()))]);
	let data = entries.length ? list.filter((row) => row && entries.every(([k, set]) => set.has(String(row[k] ?? '').toLowerCase()))) : list.slice();
	const tokens = String(search || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
	if (tokens.length && searchFields.length) data = data.filter((row) => tokens.every((tok) => searchFields.some((f) => String(row[f] ?? '').toLowerCase().includes(tok))));
	if (sort?.field && sort.direction && sort.direction !== 'none') {
		const { field } = sort, dir = sort.direction === 'desc' ? -1 : 1, vals = data.map((r) => r?.[field]).filter((v) => v !== '' && v != null);
		const isNum = vals.length > 0 && vals.every((v) => Number.isFinite(Number(v)));
		data.sort((a, b) => {
			const av = a?.[field], bv = b?.[field], ae = av === '' || av == null, be = bv === '' || bv == null;
			return (ae || be) ? (ae && be ? 0 : (ae ? 1 : -1)) : (isNum ? (Number(av) - Number(bv)) : (collator ? collator.compare(String(av), String(bv)) : String(av).localeCompare(String(bv)))) * dir;
		});
	}
	return { data, total: list.length, filtered: data.length };
}

const SUMMARIZERS = {
	'monthly-sales': (list) => {
		const total_sales = sumBy(list, (r) => r.total_sales), collected = sumBy(list, (r) => r.collected);
		return { kpis: { months_count: list.length, orders_count: sumInt(list, (r) => r.orders_count), subtotal: sumBy(list, (r) => r.subtotal), tax: sumBy(list, (r) => r.tax), total_sales, collected, outstanding: sumBy(list, (r) => r.outstanding), collection_pct: total_sales > 0 ? round2((collected / total_sales) * 100) : 0 } };
	},
	'customer-sales': (list) => ({ kpis: { customers_count: list.length, buying_customers_count: list.filter((r) => Number(r.total_ordered) > 0).length, active_orders_count: sumInt(list, (r) => r.active_orders_count), total_sales: sumBy(list, (r) => r.total_ordered), total_paid: sumBy(list, (r) => r.total_paid), open_receivables: sumBy(list, (r) => r.open_receivables) } }),
	'product-sales': (list) => {
		const total_revenue = sumBy(list, (r) => r.revenue), units_sold = sumInt(list, (r) => r.units_sold);
		return { kpis: { products_count: list.length, products_sold_count: list.filter((r) => Number(r.revenue) > 0).length, units_sold, total_revenue, avg_unit_price: units_sold > 0 ? round2(total_revenue / units_sold) : 0 } };
	},
	receivables: (list) => {
		const overdue = list.filter((r) => r.is_overdue);
		return { kpis: { open_orders_count: list.length, debtor_customers_count: new Set(list.map((r) => r.customer_id)).size, total_invoiced: sumBy(list, (r) => r.total), total_paid: sumBy(list, (r) => r.paid_amount), total_outstanding: sumBy(list, (r) => r.outstanding_amount), overdue_orders_count: overdue.length, overdue_outstanding: sumBy(overdue, (r) => r.outstanding_amount), ninety_plus_outstanding: sumBy(list.filter((r) => r.aging_bucket === '90_plus'), (r) => r.outstanding_amount) } };
	},
	'order-status': (list) => {
		const active = list.filter((r) => r.status !== 'Cancelled'), cancelled = list.filter((r) => r.status === 'Cancelled');
		const active_orders_count = sumInt(active, (r) => r.orders_count), cancelled_orders_count = sumInt(cancelled, (r) => r.orders_count);
		return { kpis: { orders_total: active_orders_count + cancelled_orders_count, active_orders_count, cancelled_orders_count, total_sales: sumBy(active, (r) => r.total_value), collected_funds: sumBy(active, (r) => r.collected_amount), cancelled_value: sumBy(cancelled, (r) => r.total_value) } };
	},
	'project-status': (list, today) => {
		const overdue_projects_count = list.filter((r) => r.is_overdue).length, overdue_tasks_count = sumInt(list, (r) => r.overdue_tasks_count);
		const breakdownData = buildProjectStatusBreakdown(list, null, today), has_overdue_exposure = overdue_projects_count > 0 || overdue_tasks_count > 0;
		return { kpis: { projects_count: list.length, active_projects_count: list.filter((r) => r.status === 'Active').length, non_cancelled_budget: sumBy(list.filter((r) => r.status !== 'Cancelled'), (r) => r.budget), avg_progress: list.length ? Math.round(list.reduce((s, r) => s + (Number(r.progress) || 0), 0) / list.length) : 0, tasks_count: sumInt(list, (r) => r.tasks_count), completed_tasks_count: sumInt(list, (r) => r.completed_tasks_count), overdue_projects_count, overdue_tasks_count, has_overdue_exposure, has_no_overdue_exposure: !has_overdue_exposure }, chartData: breakdownData, breakdownData };
	},
	'employee-workload': (list) => {
		const overdue_tasks_count = sumInt(list, (r) => r.overdue_tasks_count);
		return { kpis: { employees_count: list.length, active_employees_count: list.filter((r) => r.status === 'Active').length, managed_projects_count: sumInt(list, (r) => r.managed_projects_count), active_tasks_count: sumInt(list, (r) => r.active_tasks_count), overdue_tasks_count, completed_tasks_count: sumInt(list, (r) => r.completed_tasks_count), high_workload_count: list.filter((r) => r.workload_level === 'High' || r.workload_level === 'Overloaded').length, has_overdue_tasks: overdue_tasks_count > 0, has_no_overdue_tasks: overdue_tasks_count === 0 } };
	},
	'low-stock': (list) => {
		const out_of_stock_count = list.filter((r) => r.is_out_of_stock).length;
		return { kpis: { alerted_products_count: list.length, out_of_stock_count, low_stock_only_count: list.length - out_of_stock_count, total_deficit: sumInt(list, (r) => r.deficit), total_replenishment_cost: sumBy(list, (r) => r.replenishment_cost), has_out_of_stock: out_of_stock_count > 0, has_no_out_of_stock: out_of_stock_count === 0 } };
	}
};

export function summarizeReportSection(key, rows = [], { today = todayIso() } = {}) {
	const list = Array.isArray(rows) ? rows : [], res = SUMMARIZERS[key]?.(list, today) || { kpis: {} };
	return { kpis: res.kpis, chartData: res.chartData ?? list, breakdownData: res.breakdownData ?? [] };
}
