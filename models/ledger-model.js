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

export const ORDER_STATUSES = Object.freeze(['Draft', 'Pending', 'Approved', 'Processing', 'Completed', 'Cancelled']);
export const APPROVAL_ORDER_STATUSES = Object.freeze(['Approved', 'Processing', 'Completed']);
export const PAYMENT_METHODS = Object.freeze(['Bank Transfer', 'Cash', 'Card']);
export const PAYMENT_STATUSES = Object.freeze(['Pending', 'Completed', 'Failed', 'Refunded']);

function isTempId(id) {
	return String(id || '').startsWith('_temp_');
}

export function normalizePaymentNumber(value) {
	return String(value ?? '').trim().toLowerCase();
}

export function hasDuplicatePaymentNumber(payments = [], paymentNumber = '', excludeId = '') {
	const needle = normalizePaymentNumber(paymentNumber);
	if (!needle) return false;
	return payments.some((rec) => {
		if (!rec || rec.id == null || isTempId(rec.id)) return false;
		if (excludeId && rec.id === excludeId) return false;
		return normalizePaymentNumber(rec.payment_number) === needle;
	});
}

export function suggestNextPaymentNumber(payments = [], year = 2026) {
	let max = 0;
	for (const rec of (payments || [])) {
		if (!rec || rec.id == null || isTempId(rec.id)) continue;
		const numMatch = String(rec.payment_number ?? '').trim().match(/^PAY-\d{4}-(\d+)$/i);
		if (numMatch) max = Math.max(max, parseInt(numMatch[1], 10));
		const idMatch = String(rec.id).trim().match(/^pay-(\d+)$/i);
		if (idMatch) max = Math.max(max, parseInt(idMatch[1], 10));
	}
	return 'PAY-' + year + '-' + String(max + 1).padStart(4, '0');
}

export function computeOrderAvailableToPay(order, orderPayments = [], excludePaymentId = '') {
	if (!order || order.status === 'Cancelled') return 0;
	const otherCompletedSum = (orderPayments || []).reduce((sum, p) => {
		if (!p || p.id == null || isTempId(p.id)) return sum;
		if (excludePaymentId && p.id === excludePaymentId) return sum;
		if (p.order_id !== order.id || p.status !== 'Completed') return sum;
		return sum + Math.max(0, Number(p.amount) || 0);
	}, 0);
	return round2(Math.max(0, round2(order.total) - otherCompletedSum));
}

export function validatePaymentRules({ order, existingPayment = null, orderPayments = [], amount, status } = {}) {
	if (!order) {
		return { ok: false, error: 'order_required', availableToPay: 0, customerId: '' };
	}
	const availableToPay = computeOrderAvailableToPay(order, orderPayments, existingPayment?.id || '');
	const customerId = order.customer_id || '';

	const amtEmpty = amount === '' || amount == null || (typeof amount === 'string' && amount.trim() === '');
	const amtNum = amtEmpty ? NaN : Number(amount);
	const amt = round2(amtNum);
	if (!Number.isFinite(amtNum) || amt <= 0) {
		return { ok: false, error: 'amount_positive', availableToPay, customerId };
	}

	if (order.status === 'Cancelled') {
		if (status === 'Completed' && (!existingPayment || existingPayment.status !== 'Completed' || existingPayment.order_id !== order.id)) {
			return { ok: false, error: 'order_cancelled', availableToPay: 0, customerId };
		}
		if (!existingPayment && status === 'Pending') {
			return { ok: false, error: 'order_cancelled', availableToPay: 0, customerId };
		}
	}

	const checkOverpayment =
		status === 'Completed' ||
		(status === 'Pending' && (!existingPayment || existingPayment.order_id !== order.id || amt !== round2(existingPayment.amount)));
	if (checkOverpayment && amt > availableToPay) {
		return { ok: false, error: 'overpayment', availableToPay, customerId };
	}

	return { ok: true, error: '', availableToPay, customerId };
}

export function isApprovalOrderStatus(status) {
	return APPROVAL_ORDER_STATUSES.includes(status);
}

export function normalizeOrderNumber(value) {
	return String(value ?? '').trim().toLowerCase();
}

export function hasDuplicateOrderNumber(orders = [], orderNumber = '', excludeId = '') {
	const needle = normalizeOrderNumber(orderNumber);
	if (!needle) return false;
	return orders.some((rec) => {
		if (!rec || rec.id == null || isTempId(rec.id)) return false;
		if (excludeId && rec.id === excludeId) return false;
		return normalizeOrderNumber(rec.order_number) === needle;
	});
}

export function suggestNextOrderNumber(orders = [], year = 2026) {
	let max = 0;
	for (const rec of (orders || [])) {
		if (!rec || rec.id == null || isTempId(rec.id)) continue;
		const numMatch = String(rec.order_number ?? '').trim().match(/^ORD-\d{4}-(\d+)$/i);
		if (numMatch) max = Math.max(max, parseInt(numMatch[1], 10));
		const idMatch = String(rec.id).trim().match(/^ord-(\d+)$/i);
		if (idMatch) max = Math.max(max, parseInt(idMatch[1], 10));
	}
	return 'ORD-' + year + '-' + String(max + 1).padStart(4, '0');
}

export function canTransitionOrderForCustomer(customer, nextStatus, existingOrder = null) {
	if (
		customer?.status === 'Suspended' &&
		isApprovalOrderStatus(nextStatus) &&
		(!existingOrder || existingOrder.status !== nextStatus || existingOrder.customer_id !== customer.id)
	) {
		return false;
	}
	return true;
}

export function validateOrderItemsDraft(rows = [], productsById = new Map(), savedItemsById = new Map()) {
	const list = Array.isArray(rows) ? rows : [];
	const emptyItems = list.length === 0;
	const invalidRows = [];
	const inactiveRows = [];
	const normalizedItems = [];

	for (let index = 0; index < list.length; index++) {
		const row = list[index];
		const product_id = String(row?.product_id ?? '').trim();
		const hasProduct = Boolean(product_id && productsById.has(product_id));

		const qtyEmpty = row?.quantity === '' || row?.quantity == null || (typeof row.quantity === 'string' && row.quantity.trim() === '');
		const qtyNum = qtyEmpty ? NaN : Number(row.quantity);
		const qtyValid = Number.isFinite(qtyNum) && Number.isInteger(qtyNum) && qtyNum >= 1;

		const priceEmpty = row?.unit_price === '' || row?.unit_price == null || (typeof row.unit_price === 'string' && row.unit_price.trim() === '');
		const priceNum = priceEmpty ? NaN : Number(row.unit_price);
		const priceValid = Number.isFinite(priceNum) && priceNum >= 0;

		const discEmpty = row?.discount_pct === '' || row?.discount_pct == null || (typeof row.discount_pct === 'string' && row.discount_pct.trim() === '');
		const discNum = discEmpty ? 0 : Number(row.discount_pct);
		const discValid = Number.isFinite(discNum) && discNum >= 0 && discNum <= 100;

		const saved = row?.id ? savedItemsById.get(row.id) : null;
		const product = hasProduct ? productsById.get(product_id) : null;
		if (product && (!saved || saved.product_id !== product_id) && product.status !== 'Active') {
			inactiveRows.push(index);
		}

		if (!hasProduct || !qtyValid || !priceValid || !discValid) {
			invalidRows.push(index);
			continue;
		}

		const quantity = Math.trunc(qtyNum);
		const unit_price = round2(priceNum);
		const discount_pct = round2(discNum);
		normalizedItems.push({
			id: saved ? saved.id : '',
			product_id,
			quantity,
			unit_price,
			discount_pct,
			line_total: computeLineTotal(quantity, unit_price, discount_pct)
		});
	}

	return {
		ok: !emptyItems && invalidRows.length === 0 && inactiveRows.length === 0,
		emptyItems,
		invalidRows,
		inactiveRows,
		normalizedItems
	};
}

export function diffOrderItems(existingItems = [], normalizedItems = [], orderId = '') {
	const existingById = new Map();
	for (const item of (existingItems || [])) {
		if (!item || item.id == null || isTempId(item.id)) continue;
		existingById.set(item.id, item);
	}

	const keptIds = new Set();
	const toCreate = [];
	const toUpdate = [];

	for (const item of (normalizedItems || [])) {
		const data = {
			order_id: orderId,
			product_id: item.product_id,
			quantity: item.quantity,
			unit_price: item.unit_price,
			discount_pct: item.discount_pct,
			line_total: item.line_total
		};
		if (item.id && existingById.has(item.id)) {
			keptIds.add(item.id);
			const prev = existingById.get(item.id);
			if (
				prev.order_id !== data.order_id ||
				prev.product_id !== data.product_id ||
				prev.quantity !== data.quantity ||
				prev.unit_price !== data.unit_price ||
				prev.discount_pct !== data.discount_pct ||
				prev.line_total !== data.line_total
			) {
				toUpdate.push({ id: item.id, data });
			}
		} else {
			toCreate.push(data);
		}
	}

	const toDeleteIds = [];
	for (const id of existingById.keys()) {
		if (!keptIds.has(id)) toDeleteIds.push(id);
	}

	return { toCreate, toUpdate, toDeleteIds };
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
