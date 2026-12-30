/**
 * Meridian Operations — Pure Shared Analytics & Reporting Model
 * Stateless aggregation helpers shared by Phase 9 (Dashboard) and Phase 10 (Reports).
 * Zero DOM, Ashlar, IndexedDB, or UI display text dependencies.
 */
import { round2, liveRecords, todayIso, barTone, groupBy } from './_shared.js';
import { ORDER_STATUSES, CUSTOMER_TONE, ORDER_TONE, computeLineTotal, computeOrderFinancials, computeCustomerBalance } from './ledger-model.js';
import { PROJECT_STATUSES, PROJECT_TONE, isTaskOverdue, isProjectOverdue, calculateProjectProgress } from './delivery-model.js';

const sumBy = (list, fn) => round2((list || []).reduce((s, x) => s + (Number(fn(x)) || 0), 0));
const int0 = (v) => Math.max(0, Math.trunc(Number(v) || 0));
const pct = (part, total) => (total > 0 ? Math.round((part / total) * 100) : 0);

export function resolveOrdersLedger({ orders = [], orderItems = null, payments = null, customers = [] } = {}) {
	const cusById = new Map(liveRecords(customers).map((c) => [c.id, c]));
	const hasItems = Array.isArray(orderItems), hasPayments = Array.isArray(payments);
	const itemsByOrder = hasItems ? groupBy(liveRecords(orderItems).map((i) => ({ ...i, line_total: computeLineTotal(i.quantity, i.unit_price, i.discount_pct) })), (i) => i.order_id) : null;
	const paysByOrder = hasPayments ? groupBy(liveRecords(payments), (p) => p.order_id) : null;

	return liveRecords(orders).map((ord) => {
		const is_cancelled = ord.status === 'Cancelled', cus = cusById.get(ord.customer_id);
		const derived = (hasItems || hasPayments) ? computeOrderFinancials(ord, itemsByOrder?.get(ord.id) || [], paysByOrder?.get(ord.id) || []) : null;
		const total = hasItems ? derived.total : round2(ord.total);
		const paid_amount = hasPayments ? derived.paid_amount : round2(ord.paid_amount);
		const fin = (hasItems && hasPayments) ? derived : {
			items_count: hasItems ? derived.items_count : int0(ord.items_count),
			subtotal: hasItems ? derived.subtotal : round2(ord.subtotal),
			tax: hasItems ? derived.tax : round2(ord.tax),
			total, paid_amount,
			refunded_amount: hasPayments ? derived.refunded_amount : round2(ord.refunded_amount),
			outstanding_amount: is_cancelled ? 0 : round2(Math.max(0, total - paid_amount)),
			payment_status: paid_amount <= 0 ? 'Unpaid' : (paid_amount >= total ? 'Paid' : 'Partial')
		};
		return { ...ord, ...fin, customer_name: cus?.company_name || '', customer_status: cus?.status || '', is_cancelled, month: String(ord.created_at || '').slice(0, 7) };
	});
}

export function buildMonthlySalesReport(ledgerOrders = []) {
	const groups = groupBy((ledgerOrders || []).filter((o) => o && !o.is_cancelled && /^\d{4}-\d{2}$/.test(o.month || '')), (o) => o.month);
	return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, list]) => {
		const total_sales = sumBy(list, (o) => o.total), collected = sumBy(list, (o) => o.paid_amount);
		return {
			id: month, month, orders_count: list.length,
			subtotal: sumBy(list, (o) => o.subtotal), tax: sumBy(list, (o) => o.tax),
			total_sales, collected, outstanding: sumBy(list, (o) => (o.outstanding_amount > 0 ? o.outstanding_amount : 0)),
			collection_pct: pct(collected, total_sales)
		};
	});
}

export function buildCustomerSalesReport(customers = [], ledgerOrders = []) {
	const ordersByCustomer = groupBy((ledgerOrders || []).filter(Boolean), (o) => o.customer_id);
	const totalSales = sumBy((ledgerOrders || []).filter((o) => o && !o.is_cancelled), (o) => o.total);
	return liveRecords(customers).map((cus) => {
		const bal = computeCustomerBalance(ordersByCustomer.get(cus.id) || []);
		const sales_share_pct = totalSales > 0 ? round2((bal.total_ordered / totalSales) * 100) : 0;
		return {
			id: cus.id, company_name: cus.company_name || '', status: cus.status || 'Active',
			status_tone: CUSTOMER_TONE[cus.status] || 'neutral', country: cus.country || '',
			...bal, sales_share_pct, revenue_share_pct: Math.min(100, Math.round(sales_share_pct))
		};
	})
		.sort((a, b) => (b.total_ordered - a.total_ordered) || (b.open_receivables - a.open_receivables) || String(a.company_name).localeCompare(String(b.company_name)))
		.map((row, idx) => ({ ...row, rank: idx + 1 }));
}

export function buildOrderStatusBreakdown(ledgerOrders = []) {
	const all = (ledgerOrders || []).filter(Boolean), byStatus = groupBy(all, (o) => o.status);
	return ORDER_STATUSES.map((status) => {
		const list = byStatus.get(status) || [], tone = ORDER_TONE[status] || 'neutral';
		return { id: status, status, status_tone: tone, bar_tone: barTone(tone), orders_count: list.length, share_pct: pct(list.length, all.length), total_value: sumBy(list, (o) => o.total), collected_amount: sumBy(list, (o) => o.paid_amount), outstanding_amount: status === 'Cancelled' ? 0 : sumBy(list, (o) => (o.outstanding_amount > 0 ? o.outstanding_amount : 0)) };
	});
}

export function buildProjectStatusBreakdown(projects = [], tasks = null, today = todayIso()) {
	const hasTasks = Array.isArray(tasks);
	const tasksByPrj = hasTasks ? groupBy(liveRecords(tasks).map((t) => ({ ...t, is_overdue: isTaskOverdue(t, today) })), (t) => t.project_id) : null;
	const clean = liveRecords(projects).map((p) => (hasTasks ? { ...p, ...calculateProjectProgress(tasksByPrj.get(p.id) || []) } : { ...p, overdue_tasks_count: int0(p.overdue_tasks_count), progress: Math.min(100, Math.max(0, Math.round(Number(p.progress) || 0))) }));
	const byStatus = groupBy(clean, (p) => p.status);
	return PROJECT_STATUSES.map((status) => {
		const list = byStatus.get(status) || [], tone = PROJECT_TONE[status] || 'neutral';
		return { id: status, status, status_tone: tone, bar_tone: barTone(tone), projects_count: list.length, share_pct: pct(list.length, clean.length), total_budget: sumBy(list, (p) => p.budget), avg_progress: list.length ? Math.round(list.reduce((s, p) => s + (Number(p.progress) || 0), 0) / list.length) : 0, overdue_projects_count: list.filter((p) => isProjectOverdue(p, today)).length, overdue_tasks_count: list.reduce((s, p) => s + int0(p.overdue_tasks_count), 0) };
	});
}

export function buildLowStockReport(products = [], categories = []) {
	const catById = new Map(liveRecords(categories).map((c) => [c.id, c]));
	return liveRecords(products).reduce((rows, p) => {
		const stock_qty = int0(p.stock_qty), min_stock_qty = int0(p.min_stock_qty);
		if (stock_qty > min_stock_qty) return rows;
		const is_out_of_stock = stock_qty === 0, deficit = Math.max(0, min_stock_qty - stock_qty), cost_price = round2(p.cost_price);
		rows.push({ id: p.id, name: p.name || '', sku: p.sku || '', category_id: p.category_id || '', category_name: catById.get(p.category_id)?.name || '', stock_qty, min_stock_qty, is_out_of_stock, is_low_stock: !is_out_of_stock, stock_tone: is_out_of_stock ? 'error' : 'warning', deficit, stock_fill_pct: min_stock_qty > 0 ? Math.min(100, pct(stock_qty, min_stock_qty)) : 0, cost_price, replenishment_cost: round2(deficit * cost_price) });
		return rows;
	}, []).sort((a, b) => (Number(b.is_out_of_stock) - Number(a.is_out_of_stock)) || (b.deficit - a.deficit) || (a.stock_qty - b.stock_qty) || String(a.name).localeCompare(String(b.name)));
}

export function computeDashboardSnapshot(datasets = {}, { today = todayIso(), topCustomersLimit = 8 } = {}) {
	const customers = liveRecords(datasets.customers), products = liveRecords(datasets.products), categories = liveRecords(datasets.product_categories);
	const payments = liveRecords(datasets.payments), projects = liveRecords(datasets.projects), tasks = liveRecords(datasets.tasks);
	const orders = resolveOrdersLedger({ orders: datasets.orders, orderItems: Array.isArray(datasets.order_items) ? datasets.order_items : null, payments: Array.isArray(datasets.payments) ? datasets.payments : null, customers });
	const monthlySales = buildMonthlySalesReport(orders), customerSales = buildCustomerSalesReport(customers, orders);
	const ordersByStatus = buildOrderStatusBreakdown(orders), projectsByStatus = buildProjectStatusBreakdown(projects, tasks, today);
	const lowStockProducts = buildLowStockReport(products, categories);
	const nonCancelled = orders.filter((o) => !o.is_cancelled), nonCancelledIds = new Set(nonCancelled.map((o) => o.id));
	const total_order_value = sumBy(nonCancelled, (o) => o.total), collected_funds = sumBy(nonCancelled, (o) => o.paid_amount);
	const completed_tasks_count = tasks.filter((t) => t.status === 'Completed').length, overdue_tasks_count = tasks.filter((t) => isTaskOverdue(t, today)).length;
	const activeProjects = projects.filter((p) => p.status === 'Active'), tasksByPrj = groupBy(tasks, (t) => t.project_id);

	return {
		kpis: {
			customers_total: customers.length, customers_active: customers.filter((c) => c.status === 'Active').length, customers_suspended: customers.filter((c) => c.status === 'Suspended').length,
			orders_total: orders.length, active_orders_count: nonCancelled.length, cancelled_orders_count: orders.length - nonCancelled.length,
			sales_subtotal: sumBy(nonCancelled, (o) => o.subtotal), total_order_value, collected_funds,
			completed_payments_count: Array.isArray(datasets.payments) ? payments.filter((p) => p.status === 'Completed' && nonCancelledIds.has(p.order_id)).length : nonCancelled.filter((o) => o.paid_amount > 0).length,
			collection_rate_pct: total_order_value > 0 ? round2((collected_funds / total_order_value) * 100) : 0,
			unpaid_receivables: sumBy(nonCancelled, (o) => (o.outstanding_amount > 0 ? o.outstanding_amount : 0)),
			open_receivable_orders_count: nonCancelled.filter((o) => o.outstanding_amount > 0).length,
			projects_total: projects.length, active_projects_count: activeProjects.length,
			total_project_budget: sumBy(projects.filter((p) => p.status !== 'Cancelled'), (p) => p.budget),
			avg_active_project_progress: activeProjects.length ? Math.round(activeProjects.reduce((s, p) => s + calculateProjectProgress(tasksByPrj.get(p.id) || []).progress, 0) / activeProjects.length) : 0,
			tasks_total: tasks.length, completed_tasks_count, active_tasks_count: tasks.length - completed_tasks_count,
			overdue_tasks_count, has_overdue_tasks: overdue_tasks_count > 0, has_no_overdue_tasks: overdue_tasks_count === 0,
			tasks_completion_pct: pct(completed_tasks_count, tasks.length),
			low_stock_count: lowStockProducts.length, out_of_stock_count: lowStockProducts.filter((p) => p.is_out_of_stock).length
		},
		monthlySales, ordersByStatus, projectsByStatus, topCustomers: customerSales.slice(0, Math.max(1, topCustomersLimit)), customerSales, lowStockProducts
	};
}
