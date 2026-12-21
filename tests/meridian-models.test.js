import test from 'node:test';
import assert from 'node:assert/strict';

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
	reconcileLedgerRollups
} from '../models/ledger-model.js';
import {
	isTaskOverdue,
	computeWorkloadLevel,
	calculateProjectProgress,
	calculateEmployeeWorkload,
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

	const ordDefaults = createDefaults('orders', 'ord-121', '2026-12-15');
	assert.equal(ordDefaults.order_number, 'ORD-2026-0121');
	assert.equal(ordDefaults.created_at, '2026-12-15');

	// Autosave key isolation (Ashlar `ashlar-autosave:{pathname}:{identifier}` format)
	assert.equal(isMeridianAutosaveKey('ashlar-autosave:/customers:meridian-customer-form'), true);
	assert.equal(isMeridianAutosaveKey('ashlar-autosave:/orders/new:meridian-order-form'), true);
	assert.equal(isMeridianAutosaveKey('ashlar-autosave:/admin/tenants:tenant-form'), false);
	assert.equal(isMeridianAutosaveKey('ashlar:main-sidebar:data-ashlar-toggle'), false);
});
