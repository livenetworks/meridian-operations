/**
 * Meridian Operations — Pure Commercial & Financial Ledger Model
 *
 * Stateless accounting calculations for:
 * - Line item totals with percentage discounts and currency rounding
 * - Order financials (subtotal, 18% VAT, total, completed payments, refunds, cancelled exclusion, overpayment clamping, zero-total status)
 * - Customer receivables rollups across active (non-cancelled) orders
 * Zero DOM, Ashlar, or IndexedDB dependencies.
 */

export const VAT_RATE = 0.18;

function isTempId(id) {
	return String(id || '').startsWith('_temp_');
}

export function round2(value) {
	const n = Number(value);
	return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : 0;
}

export function computeLineTotal(quantity, unitPrice, discountPct = 0) {
	const qty = Math.max(0, Number(quantity) || 0);
	const price = Math.max(0, Number(unitPrice) || 0);
	const disc = Math.min(100, Math.max(0, Number(discountPct) || 0));
	return round2(qty * price * (1 - disc / 100));
}

export function computeOrderFinancials(order, items = [], payments = []) {
	const items_count = items.length;
	const subtotal = round2(items.reduce((sum, item) => sum + (Number(item.line_total) || 0), 0));
	const tax = round2(subtotal * VAT_RATE);
	const total = round2(subtotal + tax);

	const paid_amount = round2(
		payments
			.filter((p) => p && p.status === 'Completed')
			.reduce((sum, p) => sum + Math.max(0, Number(p.amount) || 0), 0)
	);
	const refunded_amount = round2(
		payments
			.filter((p) => p && p.status === 'Refunded')
			.reduce((sum, p) => sum + Math.max(0, Number(p.amount) || 0), 0)
	);

	const isCancelled = Boolean(order && order.status === 'Cancelled');
	const outstanding_amount = isCancelled ? 0 : round2(Math.max(0, total - paid_amount));
	const payment_status = paid_amount <= 0 ? 'Unpaid' : (paid_amount >= total ? 'Paid' : 'Partial');

	return {
		items_count,
		subtotal,
		tax,
		total,
		paid_amount,
		refunded_amount,
		outstanding_amount,
		payment_status
	};
}

export function computeCustomerBalance(orders = []) {
	const active = orders.filter((o) => o && o.status !== 'Cancelled');
	return {
		orders_count: orders.length,
		active_orders_count: active.length,
		total_ordered: round2(active.reduce((sum, o) => sum + (Number(o.total) || 0), 0)),
		total_paid: round2(active.reduce((sum, o) => sum + (Number(o.paid_amount) || 0), 0)),
		open_receivables: round2(active.reduce((sum, o) => sum + (Number(o.outstanding_amount) || 0), 0))
	};
}

export function reconcileLedgerRollups({ customers = [], orders = [], orderItems = [], payments = [] } = {}) {
	const itemPatches = [];
	const orderPatches = [];
	const customerPatches = [];

	const itemsByOrder = new Map();
	for (const item of orderItems) {
		if (!item || item.id == null || isTempId(item.id)) continue;
		const line_total = computeLineTotal(item.quantity, item.unit_price, item.discount_pct);
		if (item.line_total !== line_total) {
			itemPatches.push({ id: item.id, data: { line_total } });
		}
		const arr = itemsByOrder.get(item.order_id) || [];
		arr.push({ ...item, line_total });
		itemsByOrder.set(item.order_id, arr);
	}

	const paysByOrder = new Map();
	for (const pay of payments) {
		if (!pay || pay.id == null || isTempId(pay.id)) continue;
		const arr = paysByOrder.get(pay.order_id) || [];
		arr.push(pay);
		paysByOrder.set(pay.order_id, arr);
	}

	const ordersByCustomer = new Map();
	for (const ord of orders) {
		if (!ord || ord.id == null || isTempId(ord.id)) continue;
		const next = computeOrderFinancials(ord, itemsByOrder.get(ord.id) || [], paysByOrder.get(ord.id) || []);
		if (
			ord.items_count !== next.items_count ||
			ord.subtotal !== next.subtotal ||
			ord.tax !== next.tax ||
			ord.total !== next.total ||
			ord.paid_amount !== next.paid_amount ||
			ord.refunded_amount !== next.refunded_amount ||
			ord.outstanding_amount !== next.outstanding_amount ||
			ord.payment_status !== next.payment_status
		) {
			orderPatches.push({ id: ord.id, data: next });
		}
		const arr = ordersByCustomer.get(ord.customer_id) || [];
		arr.push({ ...ord, ...next });
		ordersByCustomer.set(ord.customer_id, arr);
	}

	for (const cus of customers) {
		if (!cus || cus.id == null || isTempId(cus.id)) continue;
		const next = computeCustomerBalance(ordersByCustomer.get(cus.id) || []);
		if (
			cus.orders_count !== next.orders_count ||
			cus.active_orders_count !== next.active_orders_count ||
			cus.total_ordered !== next.total_ordered ||
			cus.total_paid !== next.total_paid ||
			cus.open_receivables !== next.open_receivables
		) {
			customerPatches.push({ id: cus.id, data: next });
		}
	}

	return { itemPatches, orderPatches, customerPatches };
}
