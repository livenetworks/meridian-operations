import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launchDemo, waitForDataLayerReady } from './headless-helpers.mjs';
import { round2 } from '../models/ledger-model.js';

const seed = (name) => JSON.parse(readFileSync(new URL('../data/' + name + '.json', import.meta.url)));
const paymentsSeed = seed('payments');
const ordersSeed = seed('orders');
const customersSeed = seed('customers');

const pay001 = paymentsSeed.find((p) => p.id === 'pay-001');
const ord001 = ordersSeed.find((o) => o.id === 'ord-001');
const ord021 = ordersSeed.find((o) => o.id === 'ord-021');
const cus001 = customersSeed.find((c) => c.id === 'cus-001');

const pRow = (id) => '#payments-table [data-ashlar-table-row-id="' + id + '"]';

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

async function waitForSettled(page) {
	await page.evaluate(async () => {
		const layer = document.getElementById('meridian-data-layer');
		const ledger = document.getElementById('meridian-ledger-domain');
		for (let round = 0; round < 3; round++) {
			await Promise.all([
				layer?.meridianLocalPersistence?.settled,
				ledger?.meridianLedgerRollups?.settled,
				layer?.meridianActivityLogger?.settled,
				layer?.meridianRelations?.settled
			]);
		}
	});
}

async function replace(page, selector, text) {
	await page.click(selector);
	await page.keyboard.down('Control');
	await page.keyboard.press('a');
	await page.keyboard.up('Control');
	await page.keyboard.press('Backspace');
	await page.keyboard.type(String(text));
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

async function waitForPaymentModalReady(page, mode = null) {
	await page.waitForSelector('#payment-modal[open]', { visible: true });
	await page.waitForFunction((expectedMode) => {
		const modal = document.getElementById('payment-modal');
		const sel = document.getElementById('payment-order-id');
		if (!modal?.open || !sel || sel.options.length <= 1) return false;
		if (expectedMode && modal.getAttribute('data-ashlar-modal-mode') !== expectedMode) return false;
		return true;
	}, {}, mode);
}

async function waitForAnimationsDone(page) {
	await page.waitForFunction(() => document.getAnimations({ subtree: true }).every((a) => a.playState !== 'running'));
}

async function waitForRoute(page, path) {
	await page.waitForFunction((expected) => location.pathname === expected, {}, path);
	await page.waitForSelector('#app-outlet .page-header');
	await waitForAnimationsDone(page);
}

async function directoryChecks(page, base) {
	await page.goto(base + 'payments', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector(pRow(pay001.id));

	assert.equal(await page.$eval('#payments-table [data-ashlar-table-total]', (el) => el.textContent.trim()), '90');

	// Native store search by payment_number, reference_number, and order_id
	await replace(page, '#payment-search', 'PAY-2026-0001');
	await page.waitForFunction(() => {
		const rows = document.querySelectorAll('#payments-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === 'pay-001';
	});

	await replace(page, '#payment-search', 'BNK-2026-10002');
	await page.waitForFunction(() => {
		const rows = document.querySelectorAll('#payments-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === 'pay-001';
	});

	const expectedOrd001 = paymentsSeed.filter((p) => p.order_id === 'ord-001').length;
	await replace(page, '#payment-search', 'ord-001');
	await page.waitForFunction((n) =>
		document.querySelector('#payments-table [data-ashlar-table-filtered]')?.textContent.trim() === String(n),
	{}, expectedOrd001);

	await page.click('#payments-directory [data-ashlar-search-clear-for="payments"]');
	await page.waitForFunction(() =>
		document.querySelectorAll('#payments-table tbody [data-ashlar-table-row-id]').length === 90);

	// Filters: status (all 4) & method (all 3)
	for (const [key, value] of [
		['status', 'Pending'],
		['status', 'Completed'],
		['status', 'Failed'],
		['status', 'Refunded'],
		['method', 'Bank Transfer'],
		['method', 'Cash'],
		['method', 'Card']
	]) {
		const expected = paymentsSeed.filter((p) => p[key] === value).length;
		await filter(page, key, value);
		await page.waitForFunction((n) =>
			document.querySelector('#payments-table [data-ashlar-table-filtered]')?.textContent.trim() === String(n),
		{}, expected);
		await page.click('#payments-directory [data-ashlar-table-clear]');
		await page.waitForFunction(() =>
			document.querySelectorAll('#payments-table tbody [data-ashlar-table-row-id]').length === 90);
	}

	// Sort by payment_date and amount (asc/desc)
	const byDateAsc = [...paymentsSeed].sort((a, b) => a.payment_date.localeCompare(b.payment_date));
	const byDateDesc = [...paymentsSeed].sort((a, b) => b.payment_date.localeCompare(a.payment_date));
	await page.click('[data-ashlar-sort-field="payment_date"] [data-ashlar-sort-dir="asc"]');
	await page.waitForFunction((id) =>
		document.querySelector('#payments-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byDateAsc[0].id);
	await page.click('[data-ashlar-sort-field="payment_date"] [data-ashlar-sort-dir="desc"]');
	await page.waitForFunction((id) =>
		document.querySelector('#payments-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byDateDesc[0].id);

	const byAmtAsc = [...paymentsSeed].sort((a, b) => a.amount - b.amount);
	const byAmtDesc = [...paymentsSeed].sort((a, b) => b.amount - a.amount);
	await page.click('[data-ashlar-sort-field="amount"] [data-ashlar-sort-dir="asc"]');
	await page.waitForFunction((id) =>
		document.querySelector('#payments-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byAmtAsc[0].id);
	await page.click('[data-ashlar-sort-field="amount"] [data-ashlar-sort-dir="desc"]');
	await page.waitForFunction((id) =>
		document.querySelector('#payments-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byAmtDesc[0].id);

	await page.click('#payments-directory [data-ashlar-table-clear]');
}

async function deepLinkAndValidationChecks(page, base) {
	// Deep-link from /orders/ord-001 -> "Record Payment"
	await page.goto(base + 'orders/ord-001', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('a[href="/payments?order_id=ord-001#payment-modal"]');
	await page.click('a[href="/payments?order_id=ord-001#payment-modal"]');
	await waitForRoute(page, '/payments');
	await waitForPaymentModalReady(page, 'new');
	await page.waitForFunction(() =>
		document.getElementById('payment-order-id')?.value === 'ord-001');

	// Verify overpayment blocked (70000 > 65691.26)
	const prevOver = await countToasts(page, 'Overpayment blocked');
	await replace(page, '#payment-amount', '70000');
	await page.click('#payment-form button[type="submit"]');
	await page.waitForSelector('[data-ashlar-validate-error="overpayment"]:not(.hidden)');
	await waitForNewToast(page, 'Overpayment blocked', prevOver);
	await dismissToasts(page);

	// Verify amount <= 0 blocked
	const prevAmt = await countToasts(page, 'Invalid amount');
	await replace(page, '#payment-amount', '0');
	await page.click('#payment-form button[type="submit"]');
	await page.waitForSelector('[data-ashlar-validate-error="rangeUnderflow"]:not(.hidden), [data-ashlar-validate-error="amount_positive"]:not(.hidden)');
	await waitForNewToast(page, 'Invalid amount', prevAmt);
	await dismissToasts(page);

	// Verify duplicate payment_number blocked
	const prevDup = await countToasts(page, 'Duplicate payment number');
	await replace(page, '#payment-number', 'PAY-2026-0001');
	await replace(page, '#payment-amount', '1000');
	await page.click('#payment-form button[type="submit"]');
	await page.waitForSelector('[data-ashlar-validate-error="payment_number_taken"]:not(.hidden)');
	await waitForNewToast(page, 'Duplicate payment number', prevDup);
	await dismissToasts(page);

	// Verify Cancelled order (ord-021) Completed payment blocked
	await replace(page, '#payment-number', 'PAY-2026-0091');
	await page.select('#payment-order-id', 'ord-021');
	const prevCancel = await countToasts(page, 'Order cancelled');
	await replace(page, '#payment-amount', '100');
	await page.select('#payment-status', 'Completed');
	await page.click('#payment-form button[type="submit"]');
	await page.waitForSelector('#payment-status ~ [data-ashlar-validate-errors] [data-ashlar-validate-error="order_cancelled"]:not(.hidden)');
	await waitForNewToast(page, 'Order cancelled', prevCancel);
	await dismissToasts(page);

	// Re-select ord-001 for valid creates
	await page.select('#payment-order-id', 'ord-001');
	await page.click('#payment-modal [data-ashlar-modal-close]');
	await page.waitForFunction(() => !document.getElementById('payment-modal')?.open);
}

async function scenarioDChecks(page, base) {
	const beforeOrd = await record(page, 'orders', ord001.id);
	const beforeCus = await record(page, 'customers', cus001.id);

	// 1. Create partial Completed payment of 20000 on ord-001
	const prevCreated = await countToasts(page, 'Payment recorded');
	await page.click('a[href="#payment-modal"]');
	await waitForPaymentModalReady(page, 'new');
	await page.select('#payment-order-id', 'ord-001');
	await replace(page, '#payment-number', 'PAY-2026-0091');
	await replace(page, '#payment-amount', '20000');
	await page.select('#payment-method', 'Bank Transfer');
	await page.select('#payment-status', 'Completed');
	await replace(page, '#payment-reference', 'BNK-PHASE6-PART');
	await page.click('#payment-form button[type="submit"]');
	await waitForNewToast(page, 'Payment recorded', prevCreated);
	await waitForSettled(page);
	await dismissToasts(page);

	const partPay = (await allRecords(page, 'payments')).find((p) => p.payment_number === 'PAY-2026-0091');
	assert.ok(partPay);
	assert.equal(partPay.customer_id, 'cus-001');
	assert.equal(partPay.method, 'Bank Transfer');
	assert.equal(Object.hasOwn(partPay, 'payment_method'), false);
	assert.equal(partPay.amount, 20000);

	const afterPartOrd = await record(page, 'orders', ord001.id);
	const afterPartCus = await record(page, 'customers', cus001.id);
	assert.equal(afterPartOrd.paid_amount, round2(beforeOrd.paid_amount + 20000));
	assert.equal(afterPartOrd.outstanding_amount, round2(beforeOrd.outstanding_amount - 20000));
	assert.equal(afterPartOrd.payment_status, 'Partial');
	assert.equal(afterPartCus.total_paid, round2(beforeCus.total_paid + 20000));
	assert.equal(afterPartCus.open_receivables, round2(beforeCus.open_receivables - 20000));

	// 2. Create Pending (10000) and Failed (5000) payments on ord-001 -> must NOT change paid/outstanding
	for (const [num, amt, status] of [
		['PAY-2026-0092', '10000', 'Pending'],
		['PAY-2026-0093', '5000', 'Failed']
	]) {
		const prev = await countToasts(page, 'Payment recorded');
		await page.click('a[href="#payment-modal"]');
		await waitForPaymentModalReady(page, 'new');
		await page.select('#payment-order-id', 'ord-001');
		await replace(page, '#payment-number', num);
		await replace(page, '#payment-amount', amt);
		await page.select('#payment-status', status);
		await page.click('#payment-form button[type="submit"]');
		await waitForNewToast(page, 'Payment recorded', prev);
		await waitForSettled(page);
		await dismissToasts(page);
	}

	const pendingPay = (await allRecords(page, 'payments')).find((p) => p.payment_number === 'PAY-2026-0092');
	const failedPay = (await allRecords(page, 'payments')).find((p) => p.payment_number === 'PAY-2026-0093');
	assert.ok(pendingPay && failedPay);

	const afterNonSettledOrd = await record(page, 'orders', ord001.id);
	const afterNonSettledCus = await record(page, 'customers', cus001.id);
	assert.equal(afterNonSettledOrd.paid_amount, afterPartOrd.paid_amount);
	assert.equal(afterNonSettledOrd.outstanding_amount, afterPartOrd.outstanding_amount);
	assert.equal(afterNonSettledCus.total_paid, afterPartCus.total_paid);
	assert.equal(afterNonSettledCus.open_receivables, afterPartCus.open_receivables);

	// 3. Edit existing Completed payment (self-exclusion): raise 20000 -> 65691.26 (full remaining)
	const prevUpdated = await countToasts(page, 'Payment updated');
	await page.waitForSelector(pRow(partPay.id));
	await page.click(pRow(partPay.id) + ' a[href="#payment-modal:' + partPay.id + '"]');
	await waitForPaymentModalReady(page, 'edit');
	await replace(page, '#payment-amount', String(beforeOrd.outstanding_amount));
	await page.click('#payment-form button[type="submit"]');
	await waitForNewToast(page, 'Payment updated', prevUpdated);
	await waitForSettled(page);
	await dismissToasts(page);

	const afterPaidOrd = await record(page, 'orders', ord001.id);
	const afterPaidCus = await record(page, 'customers', cus001.id);
	assert.equal(afterPaidOrd.paid_amount, afterPaidOrd.total);
	assert.equal(afterPaidOrd.outstanding_amount, 0);
	assert.equal(afterPaidOrd.payment_status, 'Paid');
	assert.equal(afterPaidCus.total_paid, round2(beforeCus.total_paid + beforeOrd.outstanding_amount));
	assert.equal(afterPaidCus.open_receivables, round2(beforeCus.open_receivables - beforeOrd.outstanding_amount));

	// 4. Open detail view /payments/:id, check KPIs, history, activity, and Mark Refunded (2-click confirm)
	await page.click(pRow(partPay.id) + ' a[href="/payments/' + partPay.id + '"]');
	await waitForRoute(page, '/payments/' + partPay.id);
	await page.waitForSelector('#payment-kpis');
	await page.waitForSelector('#payment-order-history tbody tr');
	assert.equal(await page.$$eval('#payment-kpis [data-ashlar-stat-card]', (els) => els.length), 4);
	await page.click('a[href="#payment-tabs:activity"]');
	await page.waitForSelector('#payment-activity tbody tr');

	const prevRefund = await countToasts(page, 'Payment marked Refunded');
	const refundBtn = '[data-meridian-payment-status="Refunded"]';
	await page.click(refundBtn);
	await page.click(refundBtn);
	await waitForNewToast(page, 'Payment marked Refunded', prevRefund);
	await waitForSettled(page);
	await dismissToasts(page);

	const afterRefundOrd = await record(page, 'orders', ord001.id);
	const afterRefundCus = await record(page, 'customers', cus001.id);
	assert.equal(afterRefundOrd.paid_amount, beforeOrd.paid_amount);
	assert.equal(afterRefundOrd.outstanding_amount, beforeOrd.outstanding_amount);
	assert.equal(afterRefundOrd.refunded_amount, beforeOrd.outstanding_amount);
	assert.equal(afterRefundCus.total_paid, beforeCus.total_paid);
	assert.equal(afterRefundCus.open_receivables, beforeCus.open_receivables);

	// 5. Open Pending payment detail and click Mark Completed (+10000)
	await page.goto(base + 'payments/' + pendingPay.id, { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('[data-meridian-payment-status="Completed"]');
	const prevComplete = await countToasts(page, 'Payment marked Completed');
	await page.click('[data-meridian-payment-status="Completed"]');
	await waitForNewToast(page, 'Payment marked Completed', prevComplete);
	await waitForSettled(page);
	await dismissToasts(page);

	const afterCompleteOrd = await record(page, 'orders', ord001.id);
	const afterCompleteCus = await record(page, 'customers', cus001.id);
	assert.equal(afterCompleteOrd.paid_amount, round2(beforeOrd.paid_amount + 10000));
	assert.equal(afterCompleteOrd.outstanding_amount, round2(beforeOrd.outstanding_amount - 10000));
	assert.equal(afterCompleteCus.total_paid, round2(beforeCus.total_paid + 10000));
	assert.equal(afterCompleteCus.open_receivables, round2(beforeCus.open_receivables - 10000));

	// 6. Directory 2-click confirm delete of the completed 10000 payment -> restores balances
	await page.goto(base + 'payments', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector(pRow(pendingPay.id));
	const prevDel = await countToasts(page, 'Payment deleted');
	const delBtn = pRow(pendingPay.id) + ' [data-ashlar-table-row-action="delete"]';
	await page.click(delBtn);
	await page.click(delBtn);
	await waitForNewToast(page, 'Payment deleted', prevDel);
	await waitForSettled(page);
	await dismissToasts(page);

	assert.equal(await record(page, 'payments', pendingPay.id), null);
	const afterDelOrd = await record(page, 'orders', ord001.id);
	const afterDelCus = await record(page, 'customers', cus001.id);
	assert.equal(afterDelOrd.paid_amount, beforeOrd.paid_amount);
	assert.equal(afterDelOrd.outstanding_amount, beforeOrd.outstanding_amount);
	assert.equal(afterDelOrd.refunded_amount, beforeOrd.outstanding_amount);
	assert.equal(afterDelCus.total_paid, beforeCus.total_paid);
	assert.equal(afterDelCus.open_receivables, beforeCus.open_receivables);

	// 7. Reload persistence & cross-route checks on /orders/ord-001 and /customers/cus-001
	await page.goto(base + 'orders/ord-001', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('#order-kpis');
	await page.click('a[href="#order-tabs:payments"]');
	await page.waitForSelector('#order-payments [data-ashlar-table-row-id="' + partPay.id + '"]');
	assert.ok((await record(page, 'orders', 'ord-001')).refunded_amount === beforeOrd.outstanding_amount);

	await page.goto(base + 'customers/cus-001', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('#customer-kpis');
	assert.equal((await record(page, 'customers', 'cus-001')).open_receivables, beforeCus.open_receivables);
}

const { browser, target } = await launchDemo('phase-6-payments');
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });

const errors = [];
page.on('console', (msg) => {
	if (msg.type() === 'error') errors.push('console.error: ' + msg.text());
});
page.on('pageerror', (err) => {
	errors.push('pageerror: ' + err.message);
});

try {
	await directoryChecks(page, target.url);
	await deepLinkAndValidationChecks(page, target.url);
	await scenarioDChecks(page, target.url);
	assert.deepEqual(errors, [], 'Unexpected browser errors:\n' + errors.join('\n'));
	console.log('[phase-6-payments] PASS — directory, deep-link, guards, Scenario D, refund, delete, and reload persistence verified');
} finally {
	await browser.close();
	await target.close();
}
