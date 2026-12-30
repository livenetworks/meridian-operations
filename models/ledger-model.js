/**
 * Meridian Operations — Pure Commercial & Financial Ledger Model
 * Stateless accounting helpers for orders, line items, payments, and customer receivables.
 */
import { round2, isBlank, liveRecords, hasChanged, groupBy } from './_shared.js';

export { round2 };
export const VAT_RATE = 0.18;
export const CUSTOMER_TONE = Object.freeze({ Active: 'success', Inactive: 'neutral', Suspended: 'warning' });
export const ORDER_TONE = Object.freeze({ Draft: 'neutral', Pending: 'warning', Approved: 'info', Processing: 'info', Completed: 'success', Cancelled: 'error' });
export const PAY_STATUS_TONE = Object.freeze({ Paid: 'success', Partial: 'warning', Unpaid: 'error' });
export const ORDER_STATUSES = Object.freeze(['Draft', 'Pending', 'Approved', 'Processing', 'Completed', 'Cancelled']);
export const APPROVAL_ORDER_STATUSES = Object.freeze(['Approved', 'Processing', 'Completed']);
export const PAYMENT_METHODS = Object.freeze(['Bank Transfer', 'Cash', 'Card']);
export const PAYMENT_STATUSES = Object.freeze(['Pending', 'Completed', 'Failed', 'Refunded']);

const normalizeCode = (value) => String(value ?? '').trim().toLowerCase();
const hasDuplicateCode = (list, field, value, excludeId = '') => {
	const needle = normalizeCode(value);
	return Boolean(needle) && liveRecords(list).some((r) => (!excludeId || r.id !== excludeId) && normalizeCode(r[field]) === needle);
};
const suggestNextDocNumber = (list, field, docPrefix, idPrefix, year = 2026) => {
	const docRe = new RegExp('^' + docPrefix + '-\\d{4}-(\\d+)$', 'i');
	const idRe = new RegExp('^' + idPrefix + '-(\\d+)$', 'i');
	let max = 0;
	for (const r of liveRecords(list)) {
		const dm = String(r[field] ?? '').trim().match(docRe);
		const im = String(r.id).trim().match(idRe);
		if (dm) max = Math.max(max, parseInt(dm[1], 10));
		if (im) max = Math.max(max, parseInt(im[1], 10));
	}
	return `${docPrefix}-${year}-${String(max + 1).padStart(4, '0')}`;
};
const sumPayments = (payments, status) => round2(payments.filter((p) => p?.status === status).reduce((s, p) => s + Math.max(0, Number(p.amount) || 0), 0));

export const isApprovalOrderStatus = (status) => APPROVAL_ORDER_STATUSES.includes(status);
export const normalizePaymentNumber = normalizeCode;
export const normalizeOrderNumber = normalizeCode;
export const hasDuplicatePaymentNumber = (payments = [], num = '', excludeId = '') => hasDuplicateCode(payments, 'payment_number', num, excludeId);
export const hasDuplicateOrderNumber = (orders = [], num = '', excludeId = '') => hasDuplicateCode(orders, 'order_number', num, excludeId);
export const suggestNextPaymentNumber = (payments = [], year = 2026) => suggestNextDocNumber(payments, 'payment_number', 'PAY', 'pay', year);
export const suggestNextOrderNumber = (orders = [], year = 2026) => suggestNextDocNumber(orders, 'order_number', 'ORD', 'ord', year);

export function computeOrderAvailableToPay(order, orderPayments = [], excludePaymentId = '') {
	if (!order || order.status === 'Cancelled') return 0;
	const otherPaid = liveRecords(orderPayments).reduce((sum, p) => (
		(!excludePaymentId || p.id !== excludePaymentId) && p.order_id === order.id && p.status === 'Completed'
			? sum + Math.max(0, Number(p.amount) || 0)
			: sum
	), 0);
	return round2(Math.max(0, round2(order.total) - otherPaid));
}

export function validatePaymentRules({ order, existingPayment = null, orderPayments = [], amount, status } = {}) {
	if (!order) return { ok: false, error: 'order_required', availableToPay: 0, customerId: '' };
	const availableToPay = computeOrderAvailableToPay(order, orderPayments, existingPayment?.id || '');
	const customerId = order.customer_id || '';
	const amtNum = isBlank(amount) ? NaN : Number(amount);
	const amt = round2(amtNum);
	if (!Number.isFinite(amtNum) || amt <= 0) return { ok: false, error: 'amount_positive', availableToPay, customerId };
	if (order.status === 'Cancelled') {
		if (status === 'Completed' && (!existingPayment || existingPayment.status !== 'Completed' || existingPayment.order_id !== order.id)) {
			return { ok: false, error: 'order_cancelled', availableToPay: 0, customerId };
		}
		if (!existingPayment && status === 'Pending') return { ok: false, error: 'order_cancelled', availableToPay: 0, customerId };
	}
	const checkOver = status === 'Completed' || (status === 'Pending' && (!existingPayment || existingPayment.order_id !== order.id || amt !== round2(existingPayment.amount)));
	return checkOver && amt > availableToPay ? { ok: false, error: 'overpayment', availableToPay, customerId } : { ok: true, error: '', availableToPay, customerId };
}

export function canTransitionOrderForCustomer(customer, nextStatus, existingOrder = null) {
	return !(customer?.status === 'Suspended' && isApprovalOrderStatus(nextStatus) && (!existingOrder || existingOrder.status !== nextStatus || existingOrder.customer_id !== customer.id));
}

export function validateOrderItemsDraft(rows = [], productsById = new Map(), savedItemsById = new Map()) {
	const list = Array.isArray(rows) ? rows : [];
	const invalidRows = [], inactiveRows = [], normalizedItems = [];
	for (let i = 0; i < list.length; i++) {
		const row = list[i];
		const product_id = String(row?.product_id ?? '').trim();
		const product = product_id ? productsById.get(product_id) : null;
		const saved = row?.id ? savedItemsById.get(row.id) : null;
		const qty = isBlank(row?.quantity) ? NaN : Number(row.quantity);
		const price = isBlank(row?.unit_price) ? NaN : Number(row.unit_price);
		const disc = isBlank(row?.discount_pct) ? 0 : Number(row.discount_pct);
		if (product && (!saved || saved.product_id !== product_id) && product.status !== 'Active') inactiveRows.push(i);
		if (!product || !Number.isInteger(qty) || qty < 1 || !Number.isFinite(price) || price < 0 || !Number.isFinite(disc) || disc < 0 || disc > 100) {
			invalidRows.push(i); continue;
		}
		const quantity = Math.trunc(qty), unit_price = round2(price), discount_pct = round2(disc);
		normalizedItems.push({ id: saved ? saved.id : '', product_id, quantity, unit_price, discount_pct, line_total: computeLineTotal(quantity, unit_price, discount_pct) });
	}
	const emptyItems = list.length === 0;
	return { ok: !emptyItems && !invalidRows.length && !inactiveRows.length, emptyItems, invalidRows, inactiveRows, normalizedItems };
}

export function diffOrderItems(existingItems = [], normalizedItems = [], orderId = '') {
	const existingById = new Map(liveRecords(existingItems).map((item) => [item.id, item]));
	const keptIds = new Set(), toCreate = [], toUpdate = [];
	for (const item of normalizedItems || []) {
		const data = { order_id: orderId, product_id: item.product_id, quantity: item.quantity, unit_price: item.unit_price, discount_pct: item.discount_pct, line_total: item.line_total };
		if (item.id && existingById.has(item.id)) {
			keptIds.add(item.id);
			if (hasChanged(existingById.get(item.id), data)) toUpdate.push({ id: item.id, data });
		} else toCreate.push(data);
	}
	const toDeleteIds = [...existingById.keys()].filter((id) => !keptIds.has(id));
	return { toCreate, toUpdate, toDeleteIds };
}

export function computeLineTotal(quantity, unitPrice, discountPct = 0) {
	return round2(Math.max(0, Number(quantity) || 0) * Math.max(0, Number(unitPrice) || 0) * (1 - Math.min(100, Math.max(0, Number(discountPct) || 0)) / 100));
}

export function computeOrderFinancials(order, items = [], payments = []) {
	const subtotal = round2(items.reduce((sum, item) => sum + (Number(item.line_total) || 0), 0));
	const tax = round2(subtotal * VAT_RATE);
	const total = round2(subtotal + tax);
	const paid_amount = sumPayments(payments, 'Completed');
	const refunded_amount = sumPayments(payments, 'Refunded');
	const outstanding_amount = order?.status === 'Cancelled' ? 0 : round2(Math.max(0, total - paid_amount));
	const payment_status = paid_amount <= 0 ? 'Unpaid' : (paid_amount >= total ? 'Paid' : 'Partial');
	return { items_count: items.length, subtotal, tax, total, paid_amount, refunded_amount, outstanding_amount, payment_status };
}

export function computeCustomerBalance(orders = []) {
	const active = orders.filter((o) => o && o.status !== 'Cancelled');
	const sum = (k) => round2(active.reduce((s, o) => s + (Number(o[k]) || 0), 0));
	return { orders_count: orders.length, active_orders_count: active.length, total_ordered: sum('total'), total_paid: sum('paid_amount'), open_receivables: sum('outstanding_amount') };
}

export function reconcileLedgerRollups({ customers = [], orders = [], orderItems = [], payments = [] } = {}) {
	const itemPatches = [], orderPatches = [], customerPatches = [];
	const items = liveRecords(orderItems).map((item) => {
		const line_total = computeLineTotal(item.quantity, item.unit_price, item.discount_pct);
		if (item.line_total !== line_total) itemPatches.push({ id: item.id, data: { line_total } });
		return { ...item, line_total };
	});
	const itemsByOrder = groupBy(items, (i) => i.order_id);
	const paysByOrder = groupBy(liveRecords(payments), (p) => p.order_id);
	const ordersByCustomer = groupBy(liveRecords(orders).map((ord) => {
		const next = computeOrderFinancials(ord, itemsByOrder.get(ord.id) || [], paysByOrder.get(ord.id) || []);
		if (hasChanged(ord, next)) orderPatches.push({ id: ord.id, data: next });
		return { ...ord, ...next };
	}), (o) => o.customer_id);
	for (const cus of liveRecords(customers)) {
		const next = computeCustomerBalance(ordersByCustomer.get(cus.id) || []);
		if (hasChanged(cus, next)) customerPatches.push({ id: cus.id, data: next });
	}
	return { itemPatches, orderPatches, customerPatches };
}
