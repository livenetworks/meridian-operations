import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
	ENTITIES,
	storeIdFor,
	entityFromStoreId,
	coercePayload,
	createDefaults,
	extractSequenceNumber,
	computeEntityMaxSeq,
	formatCanonicalId,
	isMeridianAutosaveKey
} from '../models/persistence-model.js';
import {
	computeStockState,
	normalizeCatalogKey,
	hasDuplicateSku,
	hasDuplicateCategoryName,
	hasDuplicateCategoryCode,
	computeProductMargin,
	reconcileCatalogRollups
} from '../models/catalog-model.js';
import {
	round2,
	computeLineTotal,
	computeOrderFinancials,
	computeCustomerBalance,
	reconcileLedgerRollups,
	ORDER_STATUSES,
	APPROVAL_ORDER_STATUSES,
	isApprovalOrderStatus,
	normalizeOrderNumber,
	hasDuplicateOrderNumber,
	suggestNextOrderNumber,
	canTransitionOrderForCustomer,
	validateOrderItemsDraft,
	diffOrderItems,
	PAYMENT_METHODS,
	PAYMENT_STATUSES,
	normalizePaymentNumber,
	hasDuplicatePaymentNumber,
	suggestNextPaymentNumber,
	computeOrderAvailableToPay,
	validatePaymentRules
} from '../models/ledger-model.js';
import {
	EMPLOYEE_STATUSES,
	WORKLOAD_LEVELS,
	WORKLOAD_PROGRESS_MAX,
	PROJECT_STATUSES,
	PROJECT_PRIORITIES,
	TASK_STATUSES,
	TASK_PRIORITIES,
	isTaskOverdue,
	isProjectOverdue,
	computeProjectProgressTone,
	computeProjectDelayRisk,
	validateDateRange,
	validateProjectDraft,
	validateTaskDraft,
	resolveTaskCompletedAt,
	buildProjectTeamRoster,
	computeWorkloadLevel,
	calculateProjectProgress,
	findEmployeeProjectIds,
	calculateEmployeeWorkload,
	validateEmployeeHierarchy,
	reconcileDeliveryRollups
} from '../models/delivery-model.js';

test('Ledger Model: currency rounding, VAT 18%, discounts, partial payments, refunds, cancelled orders, overpayment, and zero-value orders', () => {
	// 1. Floating-point currency rounding
	assert.equal(round2(0.1 + 0.2), 0.3);
	assert.equal(round2(1.005), 1.01);
	assert.equal(round2(19.99 * 3), 59.97);

	// 2. Discounts & bounds clamping
	assert.equal(computeLineTotal(3, 100, 0), 300);
	assert.equal(computeLineTotal(3, 19.99, 12.5), 52.47);
	assert.equal(computeLineTotal(5, 80, 100), 0);
	assert.equal(computeLineTotal(2, 50, -15), 100);
	assert.equal(computeLineTotal(2, 50, 140), 0);

	const items = [
		{ id: 'itm-001', order_id: 'ord-001', quantity: 2, unit_price: 250.5, discount_pct: 10, line_total: 450.9 },
		{ id: 'itm-002', order_id: 'ord-001', quantity: 1, unit_price: 99.1, discount_pct: 0, line_total: 99.1 }
	];
	// subtotal = 550.00, tax (18%) = 99.00, total = 649.00

	// 3. Partial payment + Pending/Failed ignored + Refunded tracked separately
	const partialFin = computeOrderFinancials(
		{ id: 'ord-001', status: 'Approved' },
		items,
		[
			{ status: 'Completed', amount: 250 },
			{ status: 'Pending', amount: 399 },
			{ status: 'Failed', amount: 100 },
			{ status: 'Refunded', amount: 50 }
		]
	);
	assert.deepEqual(partialFin, {
		items_count: 2,
		subtotal: 550,
		tax: 99,
		total: 649,
		paid_amount: 250,
		refunded_amount: 50,
		outstanding_amount: 399,
		payment_status: 'Partial'
	});

	// 4. Cancelled order zeroes outstanding_amount and is excluded from customer receivables
	const cancelledFin = computeOrderFinancials(
		{ id: 'ord-002', status: 'Cancelled' },
		items,
		[{ status: 'Refunded', amount: 649 }]
	);
	assert.equal(cancelledFin.total, 649);
	assert.equal(cancelledFin.paid_amount, 0);
	assert.equal(cancelledFin.refunded_amount, 649);
	assert.equal(cancelledFin.outstanding_amount, 0);
	assert.equal(cancelledFin.payment_status, 'Unpaid');

	const customerBal = computeCustomerBalance([
		{ id: 'ord-001', status: 'Approved', ...partialFin },
		{ id: 'ord-002', status: 'Cancelled', ...cancelledFin }
	]);
	assert.deepEqual(customerBal, {
		orders_count: 2,
		active_orders_count: 1,
		total_ordered: 649,
		total_paid: 250,
		open_receivables: 399
	});

	// 5. Overpayment clamps outstanding_amount to 0 and marks order Paid
	const overpaidFin = computeOrderFinancials(
		{ id: 'ord-003', status: 'Completed' },
		items,
		[{ status: 'Completed', amount: 700 }]
	);
	assert.equal(overpaidFin.paid_amount, 700);
	assert.equal(overpaidFin.outstanding_amount, 0);
	assert.equal(overpaidFin.payment_status, 'Paid');

	// 6. Zero-value order (0 items or 100% discount), with 0 paid vs positive credit/prepayment
	const zeroUnpaid = computeOrderFinancials({ id: 'ord-004', status: 'Draft' }, [], []);
	assert.equal(zeroUnpaid.total, 0);
	assert.equal(zeroUnpaid.outstanding_amount, 0);
	assert.equal(zeroUnpaid.payment_status, 'Unpaid');

	const zeroPrepaid = computeOrderFinancials(
		{ id: 'ord-005', status: 'Draft' },
		[{ id: 'itm-009', order_id: 'ord-005', line_total: 0 }],
		[{ status: 'Completed', amount: 25 }]
	);
	assert.equal(zeroPrepaid.total, 0);
	assert.equal(zeroPrepaid.outstanding_amount, 0);
	assert.equal(zeroPrepaid.payment_status, 'Paid');

	// 7. Reconciler skips _temp_* records and produces minimal idempotent patches
	const patches = reconcileLedgerRollups({
		customers: [{ id: 'cus-001', orders_count: 0, active_orders_count: 0, total_ordered: 0, total_paid: 0, open_receivables: 0 }],
		orders: [{ id: 'ord-001', customer_id: 'cus-001', status: 'Approved', items_count: 2, subtotal: 550, tax: 99, total: 649, paid_amount: 0, refunded_amount: 0, outstanding_amount: 649, payment_status: 'Unpaid' }],
		orderItems: [
			...items,
			{ id: '_temp_optimistic', order_id: 'ord-001', quantity: 10, unit_price: 999, discount_pct: 0, line_total: 9990 }
		],
		payments: [{ id: 'pay-001', order_id: 'ord-001', status: 'Completed', amount: 250 }]
	});
	assert.equal(patches.itemPatches.length, 0);
	assert.equal(patches.orderPatches.length, 1);
	assert.equal(patches.orderPatches[0].data.outstanding_amount, 399);
	assert.equal(patches.customerPatches.length, 1);
	assert.equal(patches.customerPatches[0].data.open_receivables, 399);
});

test('Catalog Model: stock state thresholds, category product counts, and _temp_* exclusion', () => {
	assert.equal(computeStockState(0, 10), 'out_of_stock');
	assert.equal(computeStockState(-4, 5), 'out_of_stock');
	assert.equal(computeStockState(5, 5), 'low_stock');
	assert.equal(computeStockState(1, 5), 'low_stock');
	assert.equal(computeStockState(6, 5), 'in_stock');
	assert.equal(computeStockState(0, 0), 'out_of_stock');

	const { productPatches, categoryPatches } = reconcileCatalogRollups(
		[
			{ id: 'prd-001', category_id: 'cat-001', stock_qty: 0, min_stock_qty: 5, stock_state: 'in_stock' },
			{ id: 'prd-002', category_id: 'cat-001', stock_qty: 12, min_stock_qty: 5, stock_state: 'in_stock' },
			{ id: '_temp_new', category_id: 'cat-001', stock_qty: 50, min_stock_qty: 5, stock_state: 'in_stock' }
		],
		[
			{ id: 'cat-001', products_count: 1 },
			{ id: 'cat-002', products_count: 0 }
		]
	);

	assert.deepEqual(productPatches, [{ id: 'prd-001', data: { stock_state: 'out_of_stock' } }]);
	assert.deepEqual(categoryPatches, [{ id: 'cat-001', data: { products_count: 2 } }]);

	assert.equal(normalizeCatalogKey('  MRD-AUT-1001  '), 'mrd-aut-1001');
	const skuSample = [
		{ id: 'prd-001', sku: 'MRD-AUT-1001' },
		{ id: '_temp_99', sku: 'MRD-TMP-9999' }
	];
	assert.equal(hasDuplicateSku(skuSample, '  mrd-aut-1001 '), true);
	assert.equal(hasDuplicateSku(skuSample, 'MRD-AUT-1001', 'prd-001'), false);
	assert.equal(hasDuplicateSku(skuSample, 'mrd-tmp-9999'), false);
	assert.equal(hasDuplicateSku(skuSample, '   '), false);

	const catSample = [
		{ id: 'cat-001', name: 'Industrial Automation', code: 'AUT' },
		{ id: '_temp_cat', name: 'Draft Cat', code: 'DRF' }
	];
	assert.equal(hasDuplicateCategoryName(catSample, '  industrial automation '), true);
	assert.equal(hasDuplicateCategoryName(catSample, 'Industrial Automation', 'cat-001'), false);
	assert.equal(hasDuplicateCategoryName(catSample, 'draft cat'), false);
	assert.equal(hasDuplicateCategoryCode(catSample, ' aut '), true);
	assert.equal(hasDuplicateCategoryCode(catSample, 'AUT', 'cat-001'), false);
	assert.equal(hasDuplicateCategoryCode(catSample, 'drf'), false);

	assert.deepEqual(computeProductMargin(18500, 12400), { unit_margin: 6100, margin_pct: 32.97 });
	assert.deepEqual(computeProductMargin(0, 50), { unit_margin: -50, margin_pct: 0 });
});

test('Delivery Model: task overdue checks, task-driven project progress, and employee workload tiers', () => {
	const today = '2026-12-15';
	assert.equal(isTaskOverdue({ status: 'In Progress', due_date: '2026-12-14' }, today), true);
	assert.equal(isTaskOverdue({ status: 'Completed', due_date: '2026-12-01' }, today), false);
	assert.equal(isTaskOverdue({ status: 'Todo', due_date: '2026-12-15' }, today), false);

	assert.deepEqual(calculateProjectProgress([]), {
		tasks_count: 0,
		completed_tasks_count: 0,
		overdue_tasks_count: 0,
		progress: 0
	});

	const eightTasks = Array.from({ length: 8 }, (_, idx) => ({
		id: `tsk-00${idx + 1}`,
		project_id: 'prj-001',
		status: idx < 6 ? 'Completed' : 'In Progress',
		is_overdue: idx === 7
	}));
	assert.deepEqual(calculateProjectProgress(eightTasks), {
		tasks_count: 8,
		completed_tasks_count: 6,
		overdue_tasks_count: 1,
		progress: 75
	});

	assert.equal(computeWorkloadLevel(0), 'Idle');
	assert.equal(computeWorkloadLevel(3), 'Balanced');
	assert.equal(computeWorkloadLevel(6), 'High');
	assert.equal(computeWorkloadLevel(7), 'Overloaded');

	// Deduplicates project involvement when employee both manages prj-001 and executes tasks on prj-001 + prj-002
	const workload = calculateEmployeeWorkload(
		'emp-001',
		[
			{ id: 'tsk-001', project_id: 'prj-001', status: 'Completed', is_overdue: false },
			{ id: 'tsk-002', project_id: 'prj-001', status: 'In Progress', is_overdue: true },
			{ id: 'tsk-003', project_id: 'prj-002', status: 'Todo', is_overdue: false }
		],
		[
			{ id: 'prj-001', manager_id: 'emp-001' },
			{ id: 'prj-003', manager_id: 'emp-001' },
			{ id: 'prj-004', manager_id: 'emp-002' }
		]
	);
	assert.deepEqual(workload, {
		projects_count: 3,
		active_tasks_count: 2,
		completed_tasks_count: 1,
		overdue_tasks_count: 1,
		workload_level: 'Balanced'
	});

	const reconciled = reconcileDeliveryRollups({
		employees: [{ id: 'emp-001', projects_count: 1, active_tasks_count: 2, completed_tasks_count: 1, overdue_tasks_count: 1, workload_level: 'Balanced' }],
		projects: [{ id: 'prj-001', manager_id: 'emp-001', tasks_count: 0, completed_tasks_count: 0, overdue_tasks_count: 0, progress: 0 }],
		tasks: [
			{ id: 'tsk-001', project_id: 'prj-001', assignee_id: 'emp-001', status: 'Completed', due_date: '2026-12-01', is_overdue: false },
			{ id: 'tsk-002', project_id: 'prj-001', assignee_id: 'emp-001', status: 'In Progress', due_date: '2026-12-10', is_overdue: false },
			{ id: 'tsk-003', project_id: 'prj-001', assignee_id: 'emp-001', status: 'Todo', due_date: '2026-12-20', is_overdue: false }
		]
	}, today);
	assert.deepEqual(reconciled.taskPatches, [{ id: 'tsk-002', data: { is_overdue: true } }]);
	assert.equal(reconciled.projectPatches[0].data.progress, 33);
	assert.equal(reconciled.employeePatches.length, 0);
});

test('Persistence Model: store ID isolation, monotonic deleted-ID high-water mark, payload coercion, and autosave scoping', () => {
	assert.equal(ENTITIES.length, 10);
	assert.equal(storeIdFor('customers'), 'meridian_customers');
	assert.equal(entityFromStoreId('meridian_customers'), 'customers');
	assert.equal(entityFromStoreId('customers'), 'customers');
	assert.equal(entityFromStoreId('cohosted_admin_tenants'), null);
	assert.equal(entityFromStoreId('users'), null);

	// Deleted cus-033 is preserved in high-water mark via activity_logs and/or persisted floor
	assert.equal(extractSequenceNumber('customers', 'cus-033'), 33);
	assert.equal(extractSequenceNumber('customers', '_temp_abc'), 0);

	const maxFromAuditLog = computeEntityMaxSeq(
		'customers',
		[{ id: 'cus-001' }, { id: 'cus-032' }],
		[
			{ entity_type: 'customers', entity_id: 'cus-033', action: 'deleted' },
			{ entity_type: 'orders', entity_id: 'ord-120', action: 'created' }
		],
		0
	);
	assert.equal(maxFromAuditLog, 33);
	assert.equal(formatCanonicalId('customers', maxFromAuditLog + 1), 'cus-034');

	const maxFromPersisted = computeEntityMaxSeq('customers', [{ id: 'cus-032' }], [], 35);
	assert.equal(maxFromPersisted, 35);

	// Numeric & nullable FK coercion
	const coercedEmp = coercePayload('employees', { manager_id: '', active_tasks_count: '4.9' });
	assert.equal(coercedEmp.manager_id, null);
	assert.equal(coercedEmp.active_tasks_count, 4);

	const coercedPrd = coercePayload('products', { name: '  Servo Drive  ', sku: '  MRD-AUT-1099  ', sale_price: '129.995', stock_qty: '4', min_stock_qty: '5' });
	assert.equal(coercedPrd.name, 'Servo Drive');
	assert.equal(coercedPrd.sku, 'MRD-AUT-1099');
	assert.equal(coercedPrd.sale_price, 130);
	assert.equal(coercedPrd.stock_qty, 4);
	assert.equal(coercedPrd.min_stock_qty, 5);
	assert.equal(coercedPrd.stock_state, 'low_stock');

	const negPrd = coercePayload('products', { stock_qty: '-3', min_stock_qty: '5' });
	assert.equal(negPrd.stock_qty, -3);
	assert.equal(negPrd.stock_state, undefined);

	const prdDefaults = createDefaults('products', 'prd-086');
	assert.equal(prdDefaults.description, '');
	assert.equal(prdDefaults.stock_state, 'out_of_stock');

	const coercedCat = coercePayload('product_categories', { name: '  Controls  ', code: '  CTL  ' });
	assert.equal(coercedCat.name, 'Controls');
	assert.equal(coercedCat.code, 'CTL');

	const coercedOrd = coercePayload('orders', { order_number: '  ORD-2026-0121  ', notes: '  Urgent freight  ' });
	assert.equal(coercedOrd.order_number, 'ORD-2026-0121');
	assert.equal(coercedOrd.notes, 'Urgent freight');

	const ordDefaults = createDefaults('orders', 'ord-121', '2026-12-15');
	assert.equal(ordDefaults.order_number, 'ORD-2026-0121');
	assert.equal(ordDefaults.created_at, '2026-12-15');
	assert.equal(ordDefaults.expected_delivery_at, '2026-12-15');

	// Autosave key isolation (Ashlar `ashlar-autosave:{pathname}:{identifier}` format)
	assert.equal(isMeridianAutosaveKey('ashlar-autosave:/customers:meridian-customer-form'), true);
	assert.equal(isMeridianAutosaveKey('ashlar-autosave:/orders/new:meridian-order-form'), true);
	assert.equal(isMeridianAutosaveKey('ashlar-autosave:/admin/tenants:tenant-form'), false);
	assert.equal(isMeridianAutosaveKey('ashlar:main-sidebar:data-ashlar-toggle'), false);
});

test('Ledger Model Stage 1: order statuses, numbering, customer guard, item draft validation, and diffing', () => {
	assert.deepEqual(ORDER_STATUSES, ['Draft', 'Pending', 'Approved', 'Processing', 'Completed', 'Cancelled']);
	assert.deepEqual(APPROVAL_ORDER_STATUSES, ['Approved', 'Processing', 'Completed']);
	assert.equal(Object.isFrozen(ORDER_STATUSES), true);
	assert.equal(Object.isFrozen(APPROVAL_ORDER_STATUSES), true);

	assert.equal(isApprovalOrderStatus('Draft'), false);
	assert.equal(isApprovalOrderStatus('Pending'), false);
	assert.equal(isApprovalOrderStatus('Cancelled'), false);
	assert.equal(isApprovalOrderStatus('Approved'), true);
	assert.equal(isApprovalOrderStatus('Processing'), true);
	assert.equal(isApprovalOrderStatus('Completed'), true);

	assert.equal(normalizeOrderNumber('  ORD-2026-0007  '), 'ord-2026-0007');
	assert.equal(normalizeOrderNumber(null), '');

	const sampleOrders = [
		{ id: 'ord-001', order_number: 'ORD-2026-0001' },
		{ id: '_temp_99', order_number: 'ORD-2026-9999' }
	];
	assert.equal(hasDuplicateOrderNumber(sampleOrders, '  ord-2026-0001 '), true);
	assert.equal(hasDuplicateOrderNumber(sampleOrders, 'ORD-2026-0001', 'ord-001'), false);
	assert.equal(hasDuplicateOrderNumber(sampleOrders, 'ORD-2026-9999'), false);
	assert.equal(hasDuplicateOrderNumber(sampleOrders, '   '), false);

	assert.equal(suggestNextOrderNumber([]), 'ORD-2026-0001');
	assert.equal(suggestNextOrderNumber(sampleOrders, 2026), 'ORD-2026-0002');
	assert.equal(suggestNextOrderNumber([{ id: 'ord-005', order_number: 'CUSTOM-002' }]), 'ORD-2026-0006');
	assert.equal(suggestNextOrderNumber([{ id: 'ord-002', order_number: 'ORD-2025-0015' }], 2027), 'ORD-2027-0016');

	// Verify against actual 120 seed orders
	const here = path.dirname(fileURLToPath(import.meta.url));
	const seedOrders = JSON.parse(fs.readFileSync(path.resolve(here, '../data/orders.json'), 'utf8'));
	assert.equal(seedOrders.length, 120);
	assert.equal(suggestNextOrderNumber(seedOrders, 2026), 'ORD-2026-0121');

	// Suspended customer transition guard
	const suspended = { id: 'cus-003', status: 'Suspended' };
	const active = { id: 'cus-001', status: 'Active' };
	assert.equal(canTransitionOrderForCustomer(active, 'Approved', null), true);
	assert.equal(canTransitionOrderForCustomer(suspended, 'Draft', null), true);
	assert.equal(canTransitionOrderForCustomer(suspended, 'Pending', null), true);
	assert.equal(canTransitionOrderForCustomer(suspended, 'Cancelled', null), true);
	assert.equal(canTransitionOrderForCustomer(suspended, 'Approved', null), false);
	assert.equal(canTransitionOrderForCustomer(suspended, 'Processing', { customer_id: 'cus-003', status: 'Approved' }), false);
	assert.equal(canTransitionOrderForCustomer(suspended, 'Completed', { customer_id: 'cus-003', status: 'Processing' }), false);
	assert.equal(canTransitionOrderForCustomer(suspended, 'Approved', { customer_id: 'cus-003', status: 'Approved' }), true);
	assert.equal(canTransitionOrderForCustomer(suspended, 'Approved', { customer_id: 'cus-001', status: 'Approved' }), false);
	assert.equal(canTransitionOrderForCustomer(null, 'Approved', null), true);

	// Order items draft validation
	const productsById = new Map([
		['prd-001', { id: 'prd-001', status: 'Active' }],
		['prd-002', { id: 'prd-002', status: 'Inactive' }],
		['prd-003', { id: 'prd-003', status: 'Discontinued' }]
	]);
	const savedItemsById = new Map([
		['itm-001', { id: 'itm-001', order_id: 'ord-001', product_id: 'prd-002', quantity: 2, unit_price: 100, discount_pct: 0, line_total: 200 }]
	]);

	const emptyRes = validateOrderItemsDraft([], productsById, savedItemsById);
	assert.equal(emptyRes.ok, false);
	assert.equal(emptyRes.emptyItems, true);
	assert.deepEqual(emptyRes.invalidRows, []);
	assert.deepEqual(emptyRes.inactiveRows, []);

	// Existing line item keeping its saved inactive product is allowed
	const keepSavedInactive = validateOrderItemsDraft(
		[
			{ id: 'itm-001', product_id: 'prd-002', quantity: '3', unit_price: '100.5', discount_pct: '' },
			{ id: '', product_id: 'prd-001', quantity: 2, unit_price: 50, discount_pct: 10 }
		],
		productsById,
		savedItemsById
	);
	assert.equal(keepSavedInactive.ok, true);
	assert.equal(keepSavedInactive.emptyItems, false);
	assert.deepEqual(keepSavedInactive.invalidRows, []);
	assert.deepEqual(keepSavedInactive.inactiveRows, []);
	assert.deepEqual(keepSavedInactive.normalizedItems, [
		{ id: 'itm-001', product_id: 'prd-002', quantity: 3, unit_price: 100.5, discount_pct: 0, line_total: 301.5 },
		{ id: '', product_id: 'prd-001', quantity: 2, unit_price: 50, discount_pct: 10, line_total: 90 }
	]);

	// New inactive product, changed-to-inactive product, and invalid rows are rejected
	const rejected = validateOrderItemsDraft(
		[
			{ id: 'itm-001', product_id: 'prd-003', quantity: 1, unit_price: 10, discount_pct: 0 },
			{ id: '', product_id: 'prd-002', quantity: 1, unit_price: 10, discount_pct: 0 },
			{ id: '', product_id: 'prd-999', quantity: 1, unit_price: 10, discount_pct: 0 },
			{ id: '', product_id: 'prd-001', quantity: 1.5, unit_price: 10, discount_pct: 0 },
			{ id: '', product_id: 'prd-001', quantity: 0, unit_price: 10, discount_pct: 0 },
			{ id: '', product_id: 'prd-001', quantity: 1, unit_price: -5, discount_pct: 0 },
			{ id: '', product_id: 'prd-001', quantity: 1, unit_price: 10, discount_pct: 101 }
		],
		productsById,
		savedItemsById
	);
	assert.equal(rejected.ok, false);
	assert.deepEqual(rejected.inactiveRows, [0, 1]);
	assert.deepEqual(rejected.invalidRows, [2, 3, 4, 5, 6]);

	// Diffing order items (unchanged, updated, created, deleted, ignoring _temp_*)
	const existing = [
		{ id: 'itm-001', order_id: 'ord-001', product_id: 'prd-001', quantity: 2, unit_price: 50, discount_pct: 0, line_total: 100 },
		{ id: 'itm-002', order_id: 'ord-001', product_id: 'prd-002', quantity: 1, unit_price: 100, discount_pct: 0, line_total: 100 },
		{ id: 'itm-003', order_id: 'ord-001', product_id: 'prd-003', quantity: 1, unit_price: 20, discount_pct: 0, line_total: 20 },
		{ id: '_temp_opt', order_id: 'ord-001', product_id: 'prd-001', quantity: 9, unit_price: 9, discount_pct: 0, line_total: 81 }
	];
	const nextNormalized = [
		{ id: 'itm-001', product_id: 'prd-001', quantity: 2, unit_price: 50, discount_pct: 0, line_total: 100 },
		{ id: 'itm-002', product_id: 'prd-002', quantity: 3, unit_price: 100, discount_pct: 10, line_total: 270 },
		{ id: '', product_id: 'prd-001', quantity: 1, unit_price: 25, discount_pct: 0, line_total: 25 }
	];
	assert.deepEqual(diffOrderItems(existing, nextNormalized, 'ord-001'), {
		toCreate: [{ order_id: 'ord-001', product_id: 'prd-001', quantity: 1, unit_price: 25, discount_pct: 0, line_total: 25 }],
		toUpdate: [{ id: 'itm-002', data: { order_id: 'ord-001', product_id: 'prd-002', quantity: 3, unit_price: 100, discount_pct: 10, line_total: 270 } }],
		toDeleteIds: ['itm-003']
	});
});

test('Ledger Model Phase 6: payment constants, numbering, available balance, rules, and payload coercion', () => {
	assert.deepEqual(PAYMENT_METHODS, ['Bank Transfer', 'Cash', 'Card']);
	assert.deepEqual(PAYMENT_STATUSES, ['Pending', 'Completed', 'Failed', 'Refunded']);
	assert.equal(Object.isFrozen(PAYMENT_METHODS), true);
	assert.equal(Object.isFrozen(PAYMENT_STATUSES), true);

	assert.equal(normalizePaymentNumber('  PAY-2026-0009  '), 'pay-2026-0009');
	assert.equal(normalizePaymentNumber(null), '');

	const samplePayments = [
		{ id: 'pay-001', order_id: 'ord-001', payment_number: 'PAY-2026-0001', amount: 400, status: 'Completed' },
		{ id: 'pay-002', order_id: 'ord-001', payment_number: 'PAY-2026-0002', amount: 250, status: 'Pending' },
		{ id: 'pay-003', order_id: 'ord-001', payment_number: 'PAY-2026-0003', amount: 150, status: 'Failed' },
		{ id: 'pay-004', order_id: 'ord-001', payment_number: 'PAY-2026-0004', amount: 100, status: 'Refunded' },
		{ id: '_temp_pay', order_id: 'ord-001', payment_number: 'PAY-2026-9999', amount: 999, status: 'Completed' }
	];
	assert.equal(hasDuplicatePaymentNumber(samplePayments, '  pay-2026-0001 '), true);
	assert.equal(hasDuplicatePaymentNumber(samplePayments, 'PAY-2026-0001', 'pay-001'), false);
	assert.equal(hasDuplicatePaymentNumber(samplePayments, 'PAY-2026-9999'), false);
	assert.equal(hasDuplicatePaymentNumber(samplePayments, '   '), false);

	assert.equal(suggestNextPaymentNumber([]), 'PAY-2026-0001');
	assert.equal(suggestNextPaymentNumber(samplePayments, 2026), 'PAY-2026-0005');
	assert.equal(suggestNextPaymentNumber([{ id: 'pay-009', payment_number: 'CUSTOM-002' }]), 'PAY-2026-0010');

	// Verify against actual 90 seed payments
	const here = path.dirname(fileURLToPath(import.meta.url));
	const seedPayments = JSON.parse(fs.readFileSync(path.resolve(here, '../data/payments.json'), 'utf8'));
	assert.equal(seedPayments.length, 90);
	assert.equal(suggestNextPaymentNumber(seedPayments, 2026), 'PAY-2026-0091');

	// Available to pay (ignores Pending/Failed/Refunded/_temp_* and excluded payment id)
	const openOrder = { id: 'ord-001', customer_id: 'cus-001', status: 'Approved', total: 1000 };
	const cancelledOrder = { id: 'ord-021', customer_id: 'cus-003', status: 'Cancelled', total: 1000 };
	assert.equal(computeOrderAvailableToPay(openOrder, samplePayments), 600);
	assert.equal(computeOrderAvailableToPay(openOrder, samplePayments, 'pay-001'), 1000);
	assert.equal(computeOrderAvailableToPay(cancelledOrder, samplePayments), 0);
	assert.equal(computeOrderAvailableToPay(null, samplePayments), 0);

	// Rule checks
	assert.deepEqual(
		validatePaymentRules({ order: null, amount: 100, status: 'Completed' }),
		{ ok: false, error: 'order_required', availableToPay: 0, customerId: '' }
	);
	assert.equal(
		validatePaymentRules({ order: openOrder, orderPayments: samplePayments, amount: 0, status: 'Completed' }).error,
		'amount_positive'
	);
	assert.equal(
		validatePaymentRules({ order: openOrder, orderPayments: samplePayments, amount: -50, status: 'Completed' }).error,
		'amount_positive'
	);
	assert.equal(
		validatePaymentRules({ order: openOrder, orderPayments: samplePayments, amount: '', status: 'Completed' }).error,
		'amount_positive'
	);
	assert.equal(
		validatePaymentRules({ order: cancelledOrder, orderPayments: [], amount: 10, status: 'Completed' }).error,
		'order_cancelled'
	);
	assert.equal(
		validatePaymentRules({ order: cancelledOrder, orderPayments: [], amount: 10, status: 'Pending' }).error,
		'order_cancelled'
	);
	// Refunded or Failed payment edit on a cancelled order is allowed
	assert.equal(
		validatePaymentRules({
			order: cancelledOrder,
			existingPayment: { id: 'pay-085', order_id: 'ord-021', amount: 10, status: 'Refunded' },
			orderPayments: [],
			amount: 10,
			status: 'Refunded'
		}).ok,
		true
	);
	// Overpayment blocked for Completed and new Pending
	assert.equal(
		validatePaymentRules({ order: openOrder, orderPayments: samplePayments, amount: 600.01, status: 'Completed' }).error,
		'overpayment'
	);
	assert.equal(
		validatePaymentRules({ order: openOrder, orderPayments: samplePayments, amount: 600.01, status: 'Pending' }).error,
		'overpayment'
	);
	// Exact remaining balance succeeds
	assert.deepEqual(
		validatePaymentRules({ order: openOrder, orderPayments: samplePayments, amount: 600, status: 'Completed' }),
		{ ok: true, error: '', availableToPay: 600, customerId: 'cus-001' }
	);
	// Self-exclusion when editing Completed payment
	assert.deepEqual(
		validatePaymentRules({
			order: openOrder,
			existingPayment: samplePayments[0],
			orderPayments: samplePayments,
			amount: 1000,
			status: 'Completed'
		}),
		{ ok: true, error: '', availableToPay: 1000, customerId: 'cus-001' }
	);
	assert.equal(
		validatePaymentRules({
			order: openOrder,
			existingPayment: samplePayments[0],
			orderPayments: samplePayments,
			amount: 1000.01,
			status: 'Completed'
		}).error,
		'overpayment'
	);
	// Failed/Refunded bypass overpayment check
	assert.equal(
		validatePaymentRules({ order: openOrder, orderPayments: samplePayments, amount: 1500, status: 'Failed' }).ok,
		true
	);
	// Editing notes/date of an existing Pending payment with unchanged amount skips overpayment guard
	assert.equal(
		validatePaymentRules({
			order: openOrder,
			existingPayment: { id: 'pay-002', order_id: 'ord-001', amount: 900, status: 'Pending' },
			orderPayments: samplePayments,
			amount: 900,
			status: 'Pending'
		}).ok,
		true
	);

	// Payload coercion trims strings and parses amount
	const coercedPay = coercePayload('payments', {
		payment_number: '  PAY-2026-0091  ',
		reference_number: '  BNK-99  ',
		notes: '  Wire receipt  ',
		method: 'Card',
		amount: '1250.456'
	});
	assert.equal(coercedPay.payment_number, 'PAY-2026-0091');
	assert.equal(coercedPay.reference_number, 'BNK-99');
	assert.equal(coercedPay.notes, 'Wire receipt');
	assert.equal(coercedPay.method, 'Card');
	assert.equal(coercedPay.amount, 1250.46);
});

test('Delivery Model Phase 7: employee constants, payload coercion, hierarchy cycles, and project ID deduplication', () => {
	assert.deepEqual(EMPLOYEE_STATUSES, ['Active', 'On Leave', 'Inactive']);
	assert.deepEqual(WORKLOAD_LEVELS, ['Idle', 'Balanced', 'High', 'Overloaded']);
	assert.equal(Object.isFrozen(EMPLOYEE_STATUSES), true);
	assert.equal(Object.isFrozen(WORKLOAD_LEVELS), true);
	assert.equal(WORKLOAD_PROGRESS_MAX, 8);

	const coerced = coercePayload('employees', {
		full_name: '  Mia Kralj  ',
		position: '  Analyst ',
		department: ' Finance ',
		email: ' mia@meridian.example ',
		phone: ' +43 1 590 9999 ',
		manager_id: '   '
	});
	assert.equal(coerced.full_name, 'Mia Kralj');
	assert.equal(coerced.position, 'Analyst');
	assert.equal(coerced.department, 'Finance');
	assert.equal(coerced.email, 'mia@meridian.example');
	assert.equal(coerced.phone, '+43 1 590 9999');
	assert.equal(coerced.manager_id, null);

	const empDefaults = createDefaults('employees', 'emp-013', '2026-12-29');
	assert.equal(empDefaults.phone, '');
	assert.equal(empDefaults.hire_date, '2026-12-29');
	assert.equal(empDefaults.status, 'Active');
	assert.equal(empDefaults.manager_id, null);
	assert.equal(empDefaults.workload_level, 'Idle');
	assert.equal(empDefaults.projects_count, 0);
	assert.equal(empDefaults.active_tasks_count, 0);
	assert.equal(empDefaults.completed_tasks_count, 0);
	assert.equal(empDefaults.overdue_tasks_count, 0);

	// Guard against completed tasks flagged is_overdue
	assert.equal(calculateProjectProgress([
		{ id: 't1', status: 'Completed', is_overdue: true },
		{ id: 't2', status: 'In Progress', is_overdue: true }
	]).overdue_tasks_count, 1);
	assert.equal(calculateEmployeeWorkload('emp-001', [
		{ id: 't1', project_id: 'prj-001', assignee_id: 'emp-001', status: 'Completed', is_overdue: true },
		{ id: 't2', project_id: 'prj-001', assignee_id: 'emp-001', status: 'Todo', is_overdue: true }
	], []).overdue_tasks_count, 1);

	const here = path.dirname(fileURLToPath(import.meta.url));
	const seedEmployees = JSON.parse(fs.readFileSync(path.resolve(here, '../data/employees.json'), 'utf8'));
	const seedProjects = JSON.parse(fs.readFileSync(path.resolve(here, '../data/projects.json'), 'utf8'));
	const seedTasks = JSON.parse(fs.readFileSync(path.resolve(here, '../data/tasks.json'), 'utf8'));

	assert.deepEqual(validateEmployeeHierarchy(seedEmployees, 'emp-001', null), { ok: true, error: '' });
	assert.deepEqual(validateEmployeeHierarchy(seedEmployees, 'emp-001', ''), { ok: true, error: '' });
	assert.deepEqual(validateEmployeeHierarchy(seedEmployees, 'emp-004', 'emp-002'), { ok: true, error: '' });
	assert.deepEqual(validateEmployeeHierarchy(seedEmployees, '', 'emp-001'), { ok: true, error: '' });
	assert.deepEqual(validateEmployeeHierarchy(seedEmployees, 'emp-001', 'emp-001'), { ok: false, error: 'manager_self' });
	assert.deepEqual(validateEmployeeHierarchy(seedEmployees, 'emp-001', 'emp-002'), { ok: false, error: 'manager_cycle' });
	assert.deepEqual(validateEmployeeHierarchy(seedEmployees, 'emp-001', 'emp-004'), { ok: false, error: 'manager_cycle' });
	assert.deepEqual(validateEmployeeHierarchy(seedEmployees, 'emp-001', 'emp-999'), { ok: false, error: 'manager_missing' });

	for (const emp of seedEmployees) {
		assert.equal(findEmployeeProjectIds(emp.id, seedProjects, seedTasks).length, emp.projects_count, emp.id + ' projects_count mismatch');
	}
	assert.equal(findEmployeeProjectIds('emp-001', seedProjects, seedTasks).length, 4);
	assert.equal(findEmployeeProjectIds('emp-002', seedProjects, seedTasks).length, 7);
	assert.equal(findEmployeeProjectIds('emp-004', seedProjects, seedTasks).length, 8);
	assert.equal(findEmployeeProjectIds('emp-012', seedProjects, seedTasks).length, 0);
});

test('Delivery Model Phase 8: project/task enums, overdue/risk tones, validation, completed_at, team roster, and payload coercion', () => {
	assert.deepEqual(PROJECT_STATUSES, ['Planning', 'Active', 'On Hold', 'Completed', 'Cancelled']);
	assert.deepEqual(PROJECT_PRIORITIES, ['Low', 'Medium', 'High', 'Critical']);
	assert.deepEqual(TASK_STATUSES, ['Todo', 'In Progress', 'Review', 'Completed']);
	assert.deepEqual(TASK_PRIORITIES, ['Low', 'Medium', 'High', 'Critical']);
	assert.equal(Object.isFrozen(PROJECT_STATUSES), true);
	assert.equal(Object.isFrozen(PROJECT_PRIORITIES), true);
	assert.equal(Object.isFrozen(TASK_STATUSES), true);
	assert.equal(Object.isFrozen(TASK_PRIORITIES), true);

	const today = '2026-12-30';
	assert.equal(isProjectOverdue({ status: 'Active', due_date: '2026-12-29' }, today), true);
	assert.equal(isProjectOverdue({ status: 'Active', due_date: '2026-12-30' }, today), false);
	assert.equal(isProjectOverdue({ status: 'Completed', due_date: '2025-01-01' }, today), false);
	assert.equal(isProjectOverdue({ status: 'Cancelled', due_date: '2025-01-01' }, today), false);

	assert.equal(computeProjectProgressTone(null, today), '');
	assert.equal(computeProjectProgressTone({ status: 'Cancelled', due_date: '2027-01-01' }, today), 'error');
	assert.equal(computeProjectProgressTone({ status: 'Active', due_date: '2025-12-15', overdue_tasks_count: 5 }, today), 'error');
	assert.equal(computeProjectProgressTone({ status: 'On Hold', due_date: '2027-02-28', overdue_tasks_count: 0 }, today), 'warning');
	assert.equal(computeProjectProgressTone({ status: 'Active', due_date: '2027-02-28', overdue_tasks_count: 1 }, today), 'warning');
	assert.equal(computeProjectProgressTone({ status: 'Active', due_date: '2027-02-28', overdue_tasks_count: 0 }, today), 'success');
	assert.equal(computeProjectProgressTone({ status: 'Completed', due_date: '2026-08-30', overdue_tasks_count: 0 }, today), 'success');

	assert.equal(computeProjectDelayRisk({ status: 'Completed' }, today), 'closed');
	assert.equal(computeProjectDelayRisk({ status: 'Cancelled' }, today), 'closed');
	assert.equal(computeProjectDelayRisk({ status: 'Active', due_date: '2025-12-15', overdue_tasks_count: 5 }, today), 'overdue');
	assert.equal(computeProjectDelayRisk({ status: 'On Hold', due_date: '2027-02-28', overdue_tasks_count: 0 }, today), 'at_risk');
	assert.equal(computeProjectDelayRisk({ status: 'Active', due_date: '2027-02-28', overdue_tasks_count: 2 }, today), 'at_risk');
	assert.equal(computeProjectDelayRisk({ status: 'Active', due_date: '2027-03-15', overdue_tasks_count: 0 }, today), 'on_track');

	assert.deepEqual(validateDateRange('2026-09-01', '2026-09-01'), { ok: true, error: '' });
	assert.deepEqual(validateDateRange('2026-09-01', '2026-09-02'), { ok: true, error: '' });
	assert.deepEqual(validateDateRange('2026-09-10', '2026-09-01'), { ok: false, error: 'due_before_start' });
	assert.deepEqual(validateDateRange('', '2026-09-01'), { ok: true, error: '' });

	const here = path.dirname(fileURLToPath(import.meta.url));
	const seedCustomers = JSON.parse(fs.readFileSync(path.resolve(here, '../data/customers.json'), 'utf8'));
	const seedEmployees = JSON.parse(fs.readFileSync(path.resolve(here, '../data/employees.json'), 'utf8'));
	const seedProjects = JSON.parse(fs.readFileSync(path.resolve(here, '../data/projects.json'), 'utf8'));
	const seedTasks = JSON.parse(fs.readFileSync(path.resolve(here, '../data/tasks.json'), 'utf8'));

	assert.deepEqual(validateProjectDraft({ customer_id: 'cus-001', manager_id: 'emp-002', budget: '1500.00', start_date: '2026-09-01', due_date: '2026-10-01' }, seedCustomers, seedEmployees), { ok: true, field: '', error: '' });
	assert.deepEqual(validateProjectDraft({ customer_id: 'cus-999', manager_id: 'emp-002', budget: 0 }, seedCustomers, seedEmployees), { ok: false, field: 'customer_id', error: 'customer_missing' });
	assert.deepEqual(validateProjectDraft({ customer_id: 'cus-001', manager_id: 'emp-999', budget: 0 }, seedCustomers, seedEmployees), { ok: false, field: 'manager_id', error: 'manager_missing' });
	assert.deepEqual(validateProjectDraft({ customer_id: 'cus-001', manager_id: 'emp-002', budget: -1 }, seedCustomers, seedEmployees), { ok: false, field: 'budget', error: 'budget_negative' });
	assert.deepEqual(validateProjectDraft({ customer_id: 'cus-001', manager_id: 'emp-002', budget: 100, start_date: '2026-10-02', due_date: '2026-10-01' }, seedCustomers, seedEmployees), { ok: false, field: 'due_date', error: 'due_before_start' });

	assert.deepEqual(validateTaskDraft({ project_id: 'prj-001', assignee_id: '', start_date: '2026-09-01', due_date: '2026-09-05' }, seedProjects, seedEmployees), { ok: true, field: '', error: '' });
	assert.deepEqual(validateTaskDraft({ project_id: 'prj-999', assignee_id: 'emp-004' }, seedProjects, seedEmployees), { ok: false, field: 'project_id', error: 'project_missing' });
	assert.deepEqual(validateTaskDraft({ project_id: 'prj-001', assignee_id: 'emp-999' }, seedProjects, seedEmployees), { ok: false, field: 'assignee_id', error: 'assignee_missing' });
	assert.deepEqual(validateTaskDraft({ project_id: 'prj-001', assignee_id: 'emp-004', start_date: '2026-09-10', due_date: '2026-09-09' }, seedProjects, seedEmployees), { ok: false, field: 'due_date', error: 'due_before_start' });

	// Authoritative completed_at transitions
	assert.equal(resolveTaskCompletedAt('Completed', null, today), today);
	assert.equal(resolveTaskCompletedAt('Completed', '2026-09-15', today), '2026-09-15');
	assert.equal(resolveTaskCompletedAt('Todo', '2026-09-15', today), null);
	assert.equal(resolveTaskCompletedAt('In Progress', '2026-09-15', today), null);
	assert.equal(resolveTaskCompletedAt('Review', '2026-09-15', today), null);

	// Team roster for prj-001: PM emp-002 + active assignee emp-004 (2 active / 3 total)
	const roster = buildProjectTeamRoster(seedProjects.find((p) => p.id === 'prj-001'), seedEmployees, seedTasks);
	assert.deepEqual(roster.map((r) => r.id), ['emp-002', 'emp-004']);
	assert.equal(roster[0].is_project_manager, true);
	assert.equal(roster[0].is_contributor_only, false);
	assert.equal(roster[1].is_project_manager, false);
	assert.equal(roster[1].is_contributor_only, true);
	assert.equal(roster[1].project_active_tasks_count, 2);
	assert.equal(roster[1].project_tasks_count, 3);
	assert.equal(roster[1].project_completed_tasks_count, 1);

	// Payload coercion & defaults for projects/tasks
	const coercedPrj = coercePayload('projects', { name: '  Cell  ', description: '  Desc  ', budget: '1500.00' });
	assert.equal(coercedPrj.name, 'Cell');
	assert.equal(coercedPrj.description, 'Desc');
	assert.equal(coercedPrj.budget, 1500);
	assert.equal(coercePayload('projects', { budget: '' }).budget, 0);
	assert.equal(coercePayload('projects', { budget: 'not-a-number' }).budget, 0);

	const coercedTsk = coercePayload('tasks', { title: '  Check  ', description: '  Note  ', assignee_id: '  ', completed_at: '  ' });
	assert.equal(coercedTsk.title, 'Check');
	assert.equal(coercedTsk.description, 'Note');
	assert.equal(coercedTsk.assignee_id, null);
	assert.equal(coercedTsk.completed_at, null);

	assert.equal(createDefaults('projects', 'prj-009', today).description, '');
	assert.equal(createDefaults('tasks', 'tsk-066', today).description, '');
});
