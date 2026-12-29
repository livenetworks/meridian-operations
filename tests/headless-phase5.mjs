import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launchDemo, waitForDataLayerReady } from './headless-helpers.mjs';
import { computeLineTotal, computeOrderFinancials, round2 } from '../models/ledger-model.js';

const seed = (name) => JSON.parse(readFileSync(new URL('../data/' + name + '.json', import.meta.url)));
const ordersSeed = seed('orders');
const itemsSeed = seed('order_items');
const paymentsSeed = seed('payments');
const customersSeed = seed('customers');
const productsSeed = seed('products');

const ord001 = ordersSeed.find((o) => o.id === 'ord-001');
const ord001Items = itemsSeed.filter((i) => i.order_id === 'ord-001').sort((a, b) => a.id.localeCompare(b.id));
const ord001Payments = paymentsSeed.filter((p) => p.order_id === 'ord-001');
const itm001 = itemsSeed.find((i) => i.id === 'itm-001');
const prd001 = productsSeed.find((p) => p.id === 'prd-001');
const prd002 = productsSeed.find((p) => p.id === 'prd-002');
const prd003 = productsSeed.find((p) => p.id === 'prd-003');
const prd004 = productsSeed.find((p) => p.id === 'prd-004');
const cus001 = customersSeed.find((c) => c.id === 'cus-001');
const cus003 = customersSeed.find((c) => c.id === 'cus-003');
const cus032 = customersSeed.find((c) => c.id === 'cus-032');

const oRow = (id) => '#orders-table [data-ashlar-table-row-id="' + id + '"]';
const itemRow = (idx) => '#order-items-repeater [data-ashlar-repeater-item]:nth-child(' + (idx + 1) + ')';

async function record(page, entity, id) {
	return page.evaluate((scope, key) =>
		document.getElementById('meridian_' + scope).ashlarDataStore.getById(key), entity, id);
}

async function allRecords(page, entity, filters = {}) {
	return page.evaluate(async (scope, f) => {
		const res = await document.getElementById('meridian_' + scope).ashlarDataStore.getAll({ filters: f });
		return res.data || [];
	}, entity, filters);
}

async function replace(page, selector, text) {
	await page.click(selector);
	await page.keyboard.down('Control');
	await page.keyboard.press('a');
	await page.keyboard.up('Control');
	await page.keyboard.press('Backspace');
	await page.keyboard.type(String(text));
}

async function route(page, selector, destination) {
	await page.click(selector);
	await page.waitForFunction((path) => location.pathname === path, {}, destination);
	await page.waitForSelector('#app-outlet .page-header');
	await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
}

async function filter(page, key, value) {
	const selector = '[data-ashlar-filter-key="' + key + '"][data-ashlar-filter-value="' + value + '"]';
	const popover = await page.$eval(selector, (el) => el.closest('[data-ashlar-popover]').id);
	await page.click('[data-ashlar-popover-for="' + popover + '"]');
	await page.waitForSelector(selector, { visible: true });
	await page.click(selector);
	await page.keyboard.press('Escape');
}

async function countToasts(page, substring) {
	return page.$$eval('[data-ashlar-toast-item]', (els, sub) =>
		els.filter((e) => e.textContent.includes(sub)).length, substring);
}

async function waitForNewToast(page, substring, prevCount) {
	await page.waitForFunction((sub, prev) =>
		[...document.querySelectorAll('[data-ashlar-toast-item]')].filter((e) => e.textContent.includes(sub)).length > prev,
	{}, substring, prevCount);
}

async function dismissToasts(page) {
	const closeButtons = await page.$$('[data-ashlar-toast-item] [data-ashlar-toast-close]');
	for (const btn of closeButtons) {
		await btn.click().catch(() => {});
	}
	await page.waitForFunction(() => document.querySelectorAll('[data-ashlar-toast-item]').length === 0);
}

async function waitForOrderEditorReady(page, expectedCount) {
	await page.waitForFunction((count) => {
		const form = document.getElementById('order-form');
		if (!form || form.classList.contains('hidden')) return false;
		const rows = form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]');
		if (count != null && rows.length !== count) return false;
		return [...rows].every((r) => r.querySelector('select[name$="[product_id]"]')?.options.length > 1);
	}, {}, expectedCount);
	await page.waitForFunction(() =>
		document.querySelector('#order-customer-id')?.options.length > 1);
}

async function readSummaryValues(page) {
	return page.$$eval('#order-form-summary [data-ashlar-stat-card] [data-ashlar-stat-value]',
		(els) => els.map((el) => Number(el.dataset.ashlarValue)));
}

async function directoryChecks(page, base) {
	await page.goto(base + 'orders', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector(oRow(ord001.id));

	assert.equal(await page.$eval('#orders-table [data-ashlar-table-total]', (el) => el.textContent.trim()), '120');

	// Search by order number
	await replace(page, '#order-search', 'ORD-2026-0001');
	await page.waitForFunction(() => {
		const rows = document.querySelectorAll('#orders-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === 'ord-001';
	});

	// Cross-field search by customer name
	await replace(page, '#order-search', 'Nordic Steelworks');
	await page.waitForFunction(() =>
		document.querySelector('#orders-table [data-ashlar-table-filtered]')?.textContent.trim() === '14');
	await page.click('#orders-directory [data-ashlar-search-clear-for="orders"]');
	await page.waitForFunction(() =>
		document.querySelectorAll('#orders-table tbody [data-ashlar-table-row-id]').length === 120);

	// Status & payment_status filters
	for (const [key, value] of [
		['status', 'Draft'],
		['status', 'Completed'],
		['payment_status', 'Unpaid'],
		['payment_status', 'Partial'],
		['payment_status', 'Paid']
	]) {
		const expected = ordersSeed.filter((o) => o[key] === value).length;
		await filter(page, key, value);
		await page.waitForFunction((n) =>
			document.querySelector('#orders-table [data-ashlar-table-filtered]')?.textContent.trim() === String(n),
		{}, expected);
		await page.click('#orders-directory [data-ashlar-table-clear]');
		await page.waitForFunction(() =>
			document.querySelectorAll('#orders-table tbody [data-ashlar-table-row-id]').length === 120);
	}

	// Cold reload with hashed customer filter
	await page.goto('about:blank', { waitUntil: 'domcontentloaded' });
	await page.goto(base + 'orders#orders-customer:customer_id%3Acus-001', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForFunction(() =>
		decodeURIComponent(location.hash).includes('orders-customer') &&
		decodeURIComponent(location.hash).includes('cus-001') &&
		document.querySelector('#orders-table [data-ashlar-table-filtered]')?.textContent.trim() === '14');
	await page.click('#orders-directory [data-ashlar-table-clear]');
	await page.waitForFunction(() =>
		!location.hash.includes('orders-customer') &&
		document.querySelectorAll('#orders-table tbody [data-ashlar-table-row-id]').length === 120);

	// Sorting by total and outstanding_amount (asc/desc)
	const byTotalAsc = [...ordersSeed].sort((a, b) => a.total - b.total);
	const byTotalDesc = [...ordersSeed].sort((a, b) => b.total - a.total);
	await page.click('[data-ashlar-sort-field="total"] [data-ashlar-sort-dir="asc"]');
	await page.waitForFunction((id) =>
		document.querySelector('#orders-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byTotalAsc[0].id);
	await page.click('[data-ashlar-sort-field="total"] [data-ashlar-sort-dir="desc"]');
	await page.waitForFunction((id) =>
		document.querySelector('#orders-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byTotalDesc[0].id);

	const byOutAsc = [...ordersSeed].sort((a, b) => a.outstanding_amount - b.outstanding_amount);
	const byOutDesc = [...ordersSeed].sort((a, b) => b.outstanding_amount - a.outstanding_amount);
	await page.click('[data-ashlar-sort-field="outstanding_amount"] [data-ashlar-sort-dir="asc"]');
	await page.waitForFunction((id) =>
		document.querySelector('#orders-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byOutAsc[0].id);
	await page.click('[data-ashlar-sort-field="outstanding_amount"] [data-ashlar-sort-dir="desc"]');
	await page.waitForFunction((id) =>
		document.querySelector('#orders-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byOutDesc[0].id);

	// Non-matching search -> no-results empty state -> Clear filters restores 120 rows
	await replace(page, '#order-search', 'no-such-order-9999');
	await page.waitForSelector('#orders-table [data-ashlar-empty-state="no-results"]', { visible: true });
	await page.click('#orders-table [data-ashlar-table-clear]');
	await page.waitForFunction(() =>
		document.querySelectorAll('#orders-table tbody [data-ashlar-table-row-id]').length === 120);
	console.log('  [ok] Directory (120 orders, cross-field search, filters, hashed reload, sorting, empty state & Clear)');
}

async function detailChecks(page, base) {
	await page.goto(base + 'orders/ord-001', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('#order-line-items [data-ashlar-table-row-id="itm-001"]');

	const itemIds = await page.$$eval('#order-line-items [data-ashlar-table-row-id]', (els) => els.map((el) => el.dataset.ashlarTableRowId));
	assert.equal(itemIds.length, 12);
	assert.ok(itemIds.includes('itm-001'));
	assert.ok(itemIds.includes('itm-012'));
	const histPrice = await page.$eval('#order-line-items [data-ashlar-table-row-id="itm-001"] [data-ashlar-label="Historical Unit Price"] [data-ashlar-value]',
		(el) => Number(el.dataset.ashlarValue));
	assert.equal(histPrice, 17575);
	const row12Text = await page.$eval('#order-line-items [data-ashlar-table-row-id="itm-012"]', (el) => el.textContent);
	assert.match(row12Text, /Inactive/);

	const kpiVals = await page.$$eval('#order-kpis [data-ashlar-stat-card] [data-ashlar-stat-value]',
		(els) => els.map((el) => Number(el.dataset.ashlarValue)));
	assert.deepEqual(kpiVals, [ord001.subtotal, ord001.tax, ord001.total, ord001.paid_amount, ord001.outstanding_amount]);

	// Payments tab
	await page.click('a[href="#order-tabs:payments"]');
	await page.waitForSelector('#order-payments [data-ashlar-table-row-id="pay-001"]', { visible: true });
	const payIds = await page.$$eval('#order-payments [data-ashlar-table-row-id]', (els) => els.map((el) => el.dataset.ashlarTableRowId).sort());
	assert.deepEqual(payIds, ['pay-001', 'pay-002']);

	// Cold reload with #order-tabs:payments preserves active Payments tab
	await page.goto(base + 'orders/ord-001#order-tabs:payments', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('#order-payments [data-ashlar-table-row-id="pay-001"]', { visible: true });
	const paymentsActive = await page.$eval('[data-ashlar-panel="payments"]', (el) => !el.classList.contains('hidden'));
	assert.equal(paymentsActive, true);

	// Activity tab
	await page.click('a[href="#order-tabs:activity"]');
	await page.waitForSelector('#order-activity [data-ashlar-table-row-id]', { visible: true });
	const actCount = await page.$$eval('#order-activity [data-ashlar-table-row-id]', (els) => els.length);
	assert.ok(actCount >= 1);
	console.log('  [ok] Detail (/orders/ord-001: 12 items, historical price, Inactive prd-078, KPIs, Payments tab reload, Activity)');
}

async function editAndScenarioB(page, base) {
	await page.goto(base + 'orders/ord-001/edit', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await waitForOrderEditorReady(page, 12);

	// itm-001 preserves historical unit_price 17575 (NOT prd-001's 18500)
	const itm001Price = await page.$eval(itemRow(0) + ' input[name$="[unit_price]"]', (el) => Number(el.value));
	assert.equal(itm001Price, 17575);
	assert.notEqual(itm001Price, prd001.sale_price);

	// prd-078 (Inactive) preserved and selected on row 11 (itm-012)
	const row11Product = await page.$eval(itemRow(11) + ' select[name$="[product_id]"]', (el) => el.value);
	assert.equal(row11Product, 'prd-078');

	// Add 13th row -> prd-078 MUST be excluded from new row's select
	await page.click('[data-ashlar-repeater-add-for="order-items-repeater"]');
	await waitForOrderEditorReady(page, 13);
	const hasPrd078InNewRow = await page.$eval(itemRow(12) + ' select[name$="[product_id]"]',
		(el) => [...el.options].some((o) => o.value === 'prd-078'));
	assert.equal(hasPrd078InNewRow, false);

	// Select Active product prd-002 in row 12 -> unit_price auto-populates from sale_price
	await page.select(itemRow(12) + ' select[name$="[product_id]"]', prd002.id);
	const autoPrice = await page.$eval(itemRow(12) + ' input[name$="[unit_price]"]', (el) => Number(el.value));
	assert.equal(autoPrice, prd002.sale_price);
	await replace(page, itemRow(12) + ' input[name$="[quantity]"]', '2');

	// Live summary updated immediately
	const newLine12 = computeLineTotal(2, prd002.sale_price, 0);
	const expectedWithAdded = computeOrderFinancials(
		ord001,
		[...ord001Items, { line_total: newLine12 }],
		ord001Payments
	);
	await page.waitForFunction((total) =>
		Number(document.querySelector('#order-form-summary [data-ashlar-stat-card]:nth-child(3) [data-ashlar-stat-value]')?.dataset.ashlarValue) === total,
	{}, expectedWithAdded.total);

	// Edit row 0 (itm-001) qty 1 -> 2
	await replace(page, itemRow(0) + ' input[name$="[quantity]"]', '2');

	// Remove row 10 (itm-011)
	await page.click(itemRow(10) + ' [data-ashlar-repeater-remove]');
	await page.waitForFunction(() =>
		document.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]').length === 12);

	// Expected financials after: itm-001 qty=2, itm-011 removed, new prd-002 qty=2 added
	const updatedItems = ord001Items
		.filter((i) => i.id !== 'itm-011')
		.map((i) => (i.id === 'itm-001' ? { ...i, line_total: computeLineTotal(2, itm001.unit_price, 0) } : i));
	updatedItems.push({ line_total: newLine12 });
	const expectedAfter = computeOrderFinancials(ord001, updatedItems, ord001Payments);
	const summaryAfter = await readSummaryValues(page);
	assert.deepEqual(summaryAfter, [
		expectedAfter.subtotal,
		expectedAfter.tax,
		expectedAfter.total,
		expectedAfter.paid_amount,
		expectedAfter.outstanding_amount
	]);

	// Save -> redirect to /orders/ord-001, verify Scenario B atomic rollups without reload
	await page.click('#order-form button[type="submit"]');
	await page.waitForFunction(() => location.pathname === '/orders/ord-001');
	await waitForDataLayerReady(page);
	await page.waitForFunction((total) =>
		Number(document.querySelector('#order-kpis [data-ashlar-stat-card]:nth-child(3) [data-ashlar-stat-value]')?.dataset.ashlarValue) === total,
	{}, expectedAfter.total);

	const savedOrd = await record(page, 'orders', 'ord-001');
	assert.equal(savedOrd.subtotal, expectedAfter.subtotal);
	assert.equal(savedOrd.tax, expectedAfter.tax);
	assert.equal(savedOrd.total, expectedAfter.total);
	assert.equal(savedOrd.outstanding_amount, expectedAfter.outstanding_amount);
	assert.equal(savedOrd.paid_amount, expectedAfter.paid_amount);

	const totalDelta = round2(expectedAfter.total - ord001.total);
	const outDelta = round2(expectedAfter.outstanding_amount - ord001.outstanding_amount);
	const savedCus = await record(page, 'customers', 'cus-001');
	assert.equal(savedCus.total_ordered, round2(cus001.total_ordered + totalDelta));
	assert.equal(savedCus.open_receivables, round2(cus001.open_receivables + outDelta));
	console.log('  [ok] Edit (/orders/ord-001/edit) & Scenario B (legacy price/product preserved, new row excludes Inactive, atomic rollups)');
}

async function businessRuleBlocks(page, base) {
	// Suspended customer quick approve block on /orders/ord-023
	await page.goto(base + 'orders/ord-023', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('[data-meridian-order-status="Approved"]', { visible: true });
	const prevSuspendedToasts = await countToasts(page, 'Suspended');
	await page.click('[data-meridian-order-status="Approved"]');
	await waitForNewToast(page, 'Suspended', prevSuspendedToasts);
	assert.equal((await record(page, 'orders', 'ord-023')).status, 'Draft');
	await dismissToasts(page);

	// Suspended customer on /orders/new with 2 rows + autosave reload survival
	await route(page, '#main-sidebar a[href="/orders"]', '/orders');
	await route(page, '#app-outlet a[href="/orders/new"]', '/orders/new');
	await waitForOrderEditorReady(page, 1);

	await page.select('#order-customer-id', cus003.id);
	await page.select('#order-status', 'Approved');
	await page.select(itemRow(0) + ' select[name$="[product_id]"]', prd002.id);
	await replace(page, itemRow(0) + ' input[name$="[quantity]"]', '1');

	await page.click('[data-ashlar-repeater-add-for="order-items-repeater"]');
	await waitForOrderEditorReady(page, 2);
	await page.select(itemRow(1) + ' select[name$="[product_id]"]', prd003.id);
	await replace(page, itemRow(1) + ' input[name$="[quantity]"]', '2');

	const prevSusp2 = await countToasts(page, 'Suspended');
	await page.click('#order-form button[type="submit"]');
	await page.waitForSelector('#order-form [data-ashlar-validate-error="customer_suspended"]:not(.hidden)');
	await waitForNewToast(page, 'Suspended', prevSusp2);

	// Reload and confirm 2-row autosave draft survived
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await waitForOrderEditorReady(page, 2);
	assert.equal(await page.$eval('#order-customer-id', (el) => el.value), cus003.id);
	assert.equal(await page.$eval('#order-status', (el) => el.value), 'Approved');
	assert.equal(await page.$eval(itemRow(0) + ' select[name$="[product_id]"]', (el) => el.value), prd002.id);
	assert.equal(await page.$eval(itemRow(1) + ' select[name$="[product_id]"]', (el) => el.value), prd003.id);
	assert.equal(await page.$eval(itemRow(1) + ' input[name$="[quantity]"]', (el) => el.value), '2');

	// Discard draft cleanly
	await dismissToasts(page);
	await page.click('#order-form [data-ashlar-autosave-clear]');
	await waitForOrderEditorReady(page);
	await page.waitForFunction(() => {
		const key = document.querySelector('#order-form')?.ashlarAutosave?.key;
		return Boolean(key) && localStorage.getItem(key) === null;
	});

	// Inactive product block on /orders/new (reload to guarantee clean 1-row state)
	await page.goto(base + 'orders/new', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await waitForOrderEditorReady(page, 1);

	await page.select('#order-customer-id', cus032.id);
	await page.select('#order-status', 'Draft');
	await page.$eval(itemRow(0) + ' select[name$="[product_id]"]', (sel) => {
		const opt = document.createElement('option');
		opt.value = 'prd-074';
		opt.textContent = 'Injected Inactive Product';
		sel.appendChild(opt);
	});
	await page.select(itemRow(0) + ' select[name$="[product_id]"]', 'prd-074');
	await replace(page, itemRow(0) + ' input[name$="[quantity]"]', '1');
	await replace(page, itemRow(0) + ' input[name$="[unit_price]"]', '100');

	const prevInact = await countToasts(page, 'Active product');
	await page.click('#order-form button[type="submit"]');
	await page.waitForSelector('#order-form [data-ashlar-validate-error="product_inactive"]:not(.hidden)');
	await waitForNewToast(page, 'Active product', prevInact);
	await dismissToasts(page);
	await page.click('#order-form [data-ashlar-autosave-clear]');
	console.log('  [ok] Business rules (Suspended approve + submit block + 2-row autosave reload, Inactive product block)');
}

async function lifecycleScenarioCAndDelete(page, base) {
	// Fresh clean /orders/new -> create 2-item Draft ord-121 for cus-032 (0 prior orders)
	await page.goto(base + 'orders/new', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await waitForOrderEditorReady(page, 1);

	assert.equal(cus032.orders_count, 0);
	await page.select('#order-customer-id', cus032.id);
	await page.select('#order-status', 'Draft');
	await page.select(itemRow(0) + ' select[name$="[product_id]"]', prd003.id);
	await replace(page, itemRow(0) + ' input[name$="[quantity]"]', '2');

	await page.click('[data-ashlar-repeater-add-for="order-items-repeater"]');
	await waitForOrderEditorReady(page, 2);
	await page.select(itemRow(1) + ' select[name$="[product_id]"]', prd004.id);
	await replace(page, itemRow(1) + ' input[name$="[quantity]"]', '1');

	const expectedFin = computeOrderFinancials(
		{ status: 'Draft' },
		[
			{ line_total: computeLineTotal(2, prd003.sale_price, 0) },
			{ line_total: computeLineTotal(1, prd004.sale_price, 0) }
		],
		[]
	);

	await page.click('#order-form button[type="submit"]');
	await page.waitForFunction(() => location.pathname === '/orders/ord-121');
	await waitForDataLayerReady(page);
	await page.waitForSelector('#order-kpis [data-ashlar-stat-card]');

	const created = await record(page, 'orders', 'ord-121');
	assert.equal(created.status, 'Draft');
	assert.equal(created.subtotal, expectedFin.subtotal);
	assert.equal(created.tax, expectedFin.tax);
	assert.equal(created.total, expectedFin.total);
	assert.equal(created.outstanding_amount, expectedFin.outstanding_amount);
	assert.equal((await record(page, 'customers', cus032.id)).orders_count, 1);

	// Approve ord-121 -> Approved + customer balances match
	await page.click('[data-meridian-order-status="Approved"]');
	await page.waitForFunction(async () =>
		(await document.getElementById('meridian_orders').ashlarDataStore.getById('ord-121'))?.status === 'Approved');
	await waitForDataLayerReady(page);
	const cusAfterApprove = await record(page, 'customers', cus032.id);
	assert.equal(cusAfterApprove.orders_count, 1);
	assert.equal(cusAfterApprove.total_ordered, expectedFin.total);

	// Scenario C: navigate to /products, raise prd-003 sale_price by +250
	const nextPrd003Price = round2(prd003.sale_price + 250);
	await route(page, '#main-sidebar a[href="/products"]', '/products');
	await page.waitForSelector('#products-table [data-ashlar-table-row-id="prd-003"]');
	await replace(page, '#product-search', 'prd-003');
	await page.waitForFunction(() => {
		const rows = document.querySelectorAll('#products-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === 'prd-003';
	});
	await page.click('#products-table [data-ashlar-table-row-id="prd-003"] a[href="#product-modal:prd-003"]');
	await page.waitForFunction((name) => {
		const modal = document.getElementById('product-modal');
		const form = modal?.querySelector(':scope > #product-form');
		return Boolean(modal?.open && form?.elements.id.value === 'prd-003' && form?.elements.name.value === name);
	}, {}, prd003.name);
	await replace(page, '#product-form [name="sale_price"]', String(nextPrd003Price));
	await page.click('#product-form [type="submit"]');
	await page.waitForFunction(() => !document.getElementById('product-modal').open && !location.hash.includes('product-modal'));
	await waitForDataLayerReady(page);

	// Existing ord-121 line item keeps historical price and total
	const ord121Items = await allRecords(page, 'order_items', { order_id: ['ord-121'] });
	assert.equal(ord121Items.length, 2);
	const ord121Prd003Item = ord121Items.find((i) => i.product_id === prd003.id);
	assert.equal(ord121Prd003Item.unit_price, prd003.sale_price);
	assert.equal((await record(page, 'orders', 'ord-121')).total, expectedFin.total);

	// New order form picks up the NEW sale_price for prd-003
	await route(page, '#main-sidebar a[href="/orders"]', '/orders');
	await route(page, '#app-outlet a[href="/orders/new"]', '/orders/new');
	await waitForOrderEditorReady(page, 1);
	await page.select(itemRow(0) + ' select[name$="[product_id]"]', prd003.id);
	const pickedPrice = await page.$eval(itemRow(0) + ' input[name$="[unit_price]"]', (el) => Number(el.value));
	assert.equal(pickedPrice, nextPrd003Price);
	await page.click('#order-form [data-ashlar-autosave-clear]');

	// Navigate to /orders: protected delete ord-001 (has payments) blocked
	await route(page, '#main-sidebar a[href="/orders"]', '/orders');
	await page.waitForSelector(oRow('ord-001'));
	await replace(page, '#order-search', 'ord-001');
	await page.waitForFunction(() => {
		const rows = document.querySelectorAll('#orders-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === 'ord-001';
	});
	const prevBlocked = await countToasts(page, 'linked payments');
	const del001 = oRow('ord-001') + ' [data-ashlar-confirm]';
	await page.click(del001);
	await page.waitForSelector(del001 + ' [data-ashlar-confirm-active]', { visible: true });
	await page.click(del001);
	await waitForNewToast(page, 'linked payments', prevBlocked);
	assert.ok(await record(page, 'orders', 'ord-001'));

	// Delete ord-121 (0 payments) -> succeeds, cascade deletes child order_items, cus-032 orders_count -> 0
	await replace(page, '#order-search', 'ord-121');
	await page.waitForFunction(() => {
		const rows = document.querySelectorAll('#orders-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === 'ord-121';
	});
	const del121 = oRow('ord-121') + ' [data-ashlar-confirm]';
	await page.click(del121);
	await page.waitForSelector(del121 + ' [data-ashlar-confirm-active]', { visible: true });
	await page.click(del121);
	await page.waitForSelector(oRow('ord-121'), { hidden: true });
	await waitForDataLayerReady(page);

	assert.equal(await record(page, 'orders', 'ord-121'), null);
	assert.equal((await allRecords(page, 'order_items', { order_id: ['ord-121'] })).length, 0);
	assert.equal((await record(page, 'customers', cus032.id)).orders_count, 0);

	// Reload /orders/ord-121 -> #order-missing
	await page.goto(base + 'orders/ord-121', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('#order-missing', { visible: true });
	console.log('  [ok] New ord-121 lifecycle, approve, Scenario C price change, protected delete & cascade delete verified');
}

async function run() {
	const { browser, target } = await launchDemo('headless-phase5');
	const errors = [];
	const page = await browser.newPage();
	try {
		page.setDefaultTimeout(10000);
		await page.setViewport({ width: 1440, height: 900 });
		page.on('pageerror', (error) => errors.push(error.message));
		page.on('console', (message) => {
			if (message.type() === 'error' && !message.text().includes('ERR_NAME_NOT_RESOLVED')) errors.push(message.text());
		});
		page.on('response', (response) => {
			if (response.url().startsWith(target.url) && response.status() >= 400) errors.push(response.url());
		});

		await directoryChecks(page, target.url);
		await detailChecks(page, target.url);
		await editAndScenarioB(page, target.url);
		await businessRuleBlocks(page, target.url);
		await lifecycleScenarioCAndDelete(page, target.url);
		assert.deepEqual(errors, []);
		console.log('  [ok] 0 console errors, 0 unhandled exceptions, 0 failed local HTTP responses');
	} catch (error) {
		console.error(page.url(), errors);
		throw error;
	} finally {
		await browser.close();
		await target.close();
	}
}

run().catch((error) => {
	console.error('[headless-phase5] FAILED:', error);
	process.exitCode = 1;
});
