import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchDemo, waitForDataLayerReady } from './headless-helpers.mjs';
import { ALLOWED_DATA_SOURCES } from './meridian-allowed-sources.mjs';
import { ENTITIES } from '../models/persistence-model.js';
import {
	computeLineTotal,
	computeOrderFinancials,
	computeOrderAvailableToPay,
	suggestNextPaymentNumber,
	round2
} from '../models/ledger-model.js';
import { calculateProjectProgress, calculateEmployeeWorkload } from '../models/delivery-model.js';
import { computeDashboardSnapshot } from '../models/analytics-model.js';
import { computeReportsSnapshot } from '../models/reports-model.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEV_BUNDLE_PATH = path.resolve(__dirname, '..', 'dist', 'ashlar-dev.iife.js');

const EXPECTED_COUNTS = {
	customers: 32,
	product_categories: 8,
	products: 85,
	orders: 120,
	order_items: 420,
	payments: 90,
	employees: 12,
	projects: 8,
	tasks: 65,
	activity_logs: 150
};

const REPORT_KEYS = [
	'monthly-sales',
	'customer-sales',
	'product-sales',
	'receivables',
	'order-status',
	'project-status',
	'employee-workload',
	'low-stock'
];

async function readAllStores(page) {
	return page.evaluate(async (entities) => {
		const datasets = {};
		const counts = {};
		let total = 0;
		for (const e of entities) {
			const res = await document.getElementById('meridian_' + e)?.ashlarDataStore?.getAll({});
			const rows = res?.data || [];
			datasets[e] = rows;
			counts[e] = rows.length;
			total += rows.length;
		}
		return { datasets, counts, total, today: new Date().toISOString().slice(0, 10) };
	}, ENTITIES);
}

async function settleAll(page) {
	await page.evaluate(async () => {
		const shell = document.getElementById('meridian-shell');
		const layer = document.getElementById('meridian-data-layer');
		const catalog = document.getElementById('meridian-catalog-domain');
		const ledger = document.getElementById('meridian-ledger-domain');
		const delivery = document.getElementById('meridian-delivery-domain');
		for (let round = 0; round < 4; round++) {
			await Promise.all([
				layer?.meridianLocalPersistence?.settled,
				catalog?.meridianCatalogRollups?.settled,
				ledger?.meridianLedgerRollups?.settled,
				delivery?.meridianDeliveryRollups?.settled,
				layer?.meridianActivityLogger?.settled,
				layer?.meridianRelations?.settled,
				shell?.meridianDashboard?.settled,
				shell?.meridianReports?.settled
			]);
		}
		const anims = document.getAnimations ? document.getAnimations({ subtree: true }) : [];
		await Promise.all(anims.map((a) => a.finished.catch(() => {})));
	});
}

async function waitForAnimationsDone(page) {
	await page.waitForFunction(() => document.getAnimations({ subtree: true }).every((a) => a.playState !== 'running'));
}

async function waitForRoute(page, expectedPath) {
	await page.waitForFunction((p) => location.pathname === p, {}, expectedPath);
	await page.waitForSelector('#app-outlet .page-header, #app-outlet [data-ashlar-empty-state="no-data"]');
	await waitForAnimationsDone(page);
	await settleAll(page);
}

async function navSpa(page, selector, expectedPath) {
	await page.waitForSelector(selector);
	await page.click(selector);
	await waitForRoute(page, expectedPath);
}

async function replace(page, selector, text) {
	await page.click(selector);
	await page.keyboard.down('Control');
	await page.keyboard.press('a');
	await page.keyboard.up('Control');
	await page.keyboard.press('Backspace');
	await page.keyboard.type(String(text));
}

async function dismissToasts(page) {
	const closeBtns = await page.$$('[data-ashlar-toast-item] [data-ashlar-toast-close]');
	for (const btn of closeBtns) await btn.click().catch(() => {});
	await page.waitForFunction(() => document.querySelectorAll('[data-ashlar-toast-item]').length === 0);
}

async function waitForDashboardReady(page) {
	await page.waitForSelector('#dashboard-view');
	await page.waitForFunction(() => (
		document.querySelector('#dashboard-kpi-customers [data-ashlar-stat="customers"]')?.textContent.trim() !== '--' &&
		Boolean(document.querySelector('#dashboard-monthly-revenue-chart [data-ashlar-chart-line]')?.getAttribute('points')) &&
		document.querySelectorAll('#dashboard-top-customers tbody tr[data-ashlar-table-row-id]').length > 0 &&
		document.querySelectorAll('#dashboard-recent-activity [data-ashlar-list-body] > li').length > 0
	), { timeout: 10000 });
}

async function waitForReportsReady(page) {
	await page.waitForSelector('#reports-tabs');
	await page.waitForFunction(() => (
		document.querySelectorAll('#report-monthly-sales tbody tr[data-ashlar-table-row-id]').length > 0 &&
		document.querySelectorAll('#report-low-stock tbody tr[data-ashlar-table-row-id]').length > 0 &&
		Boolean(document.querySelector('#report-monthly-revenue-chart [data-ashlar-chart-line]')?.getAttribute('points'))
	), { timeout: 10000 });
}

async function openReportTab(page, key) {
	await page.click(`#reports-tabs a[href="#reports-tabs:${key}"]`);
	await page.waitForFunction((k) => {
		const panel = document.querySelector(`[data-ashlar-panel="${k}"]`);
		return panel && !panel.hidden && !panel.classList.contains('hidden');
	}, {}, key);
}

async function waitForOrderEditorReady(page, expectedCount) {
	await page.waitForFunction((count) => {
		const form = document.getElementById('order-form');
		if (!form || form.classList.contains('hidden')) return false;
		const rows = form.querySelectorAll('#order-items-repeater [data-ashlar-repeater-item]');
		if (count != null && rows.length !== count) return false;
		return document.querySelector('#order-customer-id')?.options.length > 1 &&
			[...rows].every((r) => r.querySelector('select[name$="[product_id]"]')?.options.length > 1);
	}, {}, expectedCount);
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

async function auditRouteDom(page, label) {
	const hasInitial = await page.evaluate(() => typeof window.Ashlar?.ashlarDebug?.verify === 'function');
	if (!hasInitial) {
		await page.addScriptTag({ path: DEV_BUNDLE_PATH });
	}
	const report = await page.evaluate(() => {
		const hasVerifier = typeof window.Ashlar?.ashlarDebug?.verify === 'function';
		if (!hasVerifier) return { hasVerifier: false };
		// MUST pass { silent: true } so verifyDOM does not emit console.warn for expected coordinator-scoped store-unresolved items.
		const raw = window.Ashlar.ashlarDebug.verify(document.body, { silent: true });
		const mapIssue = (issue) => {
			const domEl = issue.element ?? issue.elements?.[0] ?? null;
			return {
				type: issue.type || '',
				attribute: issue.attribute || '',
				targetId: issue.targetId || '',
				storeName: issue.storeName || '',
				suggestion: issue.suggestion || null,
				tag: domEl?.tagName?.toLowerCase() || '',
				id: domEl?.id || '',
				message: issue.message || ''
			};
		};
		return {
			hasVerifier: true,
			idIssues: raw.idIssues.map(mapIssue),
			storeIssues: raw.storeIssues.map(mapIssue),
			uniquenessIssues: raw.uniquenessIssues.map(mapIssue),
			spellingIssues: raw.spellingIssues.map(mapIssue)
		};
	});

	assert.equal(report.hasVerifier, true, `${label}: window.Ashlar.ashlarDebug.verify must be available`);
	assert.deepEqual(report.idIssues, [], `${label}: unexpected idIssues`);
	assert.deepEqual(report.uniquenessIssues, [], `${label}: unexpected uniquenessIssues`);
	assert.deepEqual(report.spellingIssues, [], `${label}: unexpected spellingIssues`);
	for (const issue of report.storeIssues) {
		assert.equal(issue.type, 'store-unresolved', `${label}: disallowed store issue type ${issue.type}: ${issue.message}`);
		assert.ok(ALLOWED_DATA_SOURCES.has(issue.storeName), `${label}: unexpected data source "${issue.storeName}" (${issue.message})`);
	}
}

async function run() {
	const { browser, target } = await launchDemo('phase-11-final');
	let page = null;

	try {
		page = await browser.newPage();
		await page.setViewport({ width: 1440, height: 900 });

		const consoleErrors = [];
		const consoleWarnings = [];
		const pageErrors = [];
		const httpErrors = [];
		let jsonFetches = 0;

		page.on('console', (msg) => {
			if (msg.type() === 'error') {
				const text = msg.text();
				if (text.includes('ERR_NAME_NOT_RESOLVED')) return;
				consoleErrors.push(text);
			} else if (msg.type() === 'warning') {
				consoleWarnings.push(msg.text());
			}
		});
		page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
		page.on('response', (res) => {
			const url = res.url();
			const pathname = new URL(url).pathname;
			if (pathname.includes('/data/') && pathname.endsWith('.json')) jsonFetches++;
			if (url.startsWith(target.url) && res.status() >= 400) httpErrors.push(`${res.status()} ${url}`);
		});

		// 1. Cold boot baseline (fresh ephemeral origin -> 10 data/*.json fetches, 990 records)
		await page.goto(target.url, { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		await waitForDashboardReady(page);

		assert.equal(jsonFetches, 10, `Expected 10 initial data/*.json fetches, got ${jsonFetches}`);
		const seedData = await readAllStores(page);
		assert.deepEqual(seedData.counts, EXPECTED_COUNTS, 'Initial store counts must equal 990 baseline');
		assert.equal(seedData.total, 990);
		const seedSnap = {
			...seedData,
			dash: computeDashboardSnapshot(seedData.datasets, { today: seedData.today, topCustomersLimit: 8 }),
			rep: computeReportsSnapshot(seedData.datasets, { today: seedData.today })
		};
		await auditRouteDom(page, '/');
		console.log('  [ok] Cold boot hydrated 10 stores (990 records, 10 data/*.json fetches)');

		// 2. Verify all 16 application routes + * fallback + Back/Forward + #hash + ashlarDebug
		await navSpa(page, '#main-sidebar a[href="/customers"]', '/customers');
		await page.waitForSelector('#customers-table [data-ashlar-table-row-id="cus-001"]');
		assert.equal(await page.$$eval('#customers-table tbody tr[data-ashlar-table-row-id]', (r) => r.length), 32);
		await auditRouteDom(page, '/customers');

		await page.goto(target.url + 'customers/cus-001#customer-tabs:orders', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		await page.waitForSelector('#customer-orders [data-ashlar-table-row-id="ord-001"]', { visible: true });
		await auditRouteDom(page, '/customers/cus-001#customer-tabs:orders');

		await navSpa(page, '#main-sidebar a[href="/products"]', '/products');
		await page.waitForSelector('#products-table [data-ashlar-table-row-id="prd-001"]');
		await page.click('#products-tabs a[href="#products-tabs:categories"]');
		await page.waitForSelector('#categories-table [data-ashlar-table-row-id="cat-001"]', { visible: true });
		await auditRouteDom(page, '/products');

		await page.goto(target.url + 'products/prd-001', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		await page.waitForSelector('#product-detail #product-kpis');
		await auditRouteDom(page, '/products/prd-001');

		await navSpa(page, '#main-sidebar a[href="/orders"]', '/orders');
		await page.waitForSelector('#orders-table [data-ashlar-table-row-id="ord-001"]');
		await auditRouteDom(page, '/orders');

		await navSpa(page, '#app-outlet a[href="/orders/new"]', '/orders/new');
		await waitForOrderEditorReady(page, 1);
		await auditRouteDom(page, '/orders/new');

		await page.goto(target.url + 'orders/ord-001#order-tabs:payments', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		await page.waitForSelector('#order-payments [data-ashlar-table-row-id="pay-001"]', { visible: true });
		await auditRouteDom(page, '/orders/ord-001#order-tabs:payments');

		await navSpa(page, '#app-outlet a[href="/orders/ord-001/edit"]', '/orders/ord-001/edit');
		await waitForOrderEditorReady(page, 12);
		await auditRouteDom(page, '/orders/ord-001/edit');

		await navSpa(page, '#main-sidebar a[href="/payments"]', '/payments');
		await page.waitForSelector('#payments-table [data-ashlar-table-row-id="pay-001"]');
		await auditRouteDom(page, '/payments');

		await page.goto(target.url + 'payments/pay-001', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		await page.waitForSelector('#payment-kpis');
		await auditRouteDom(page, '/payments/pay-001');

		await navSpa(page, '#main-sidebar a[href="/projects"]', '/projects');
		await page.waitForSelector('#projects-table [data-ashlar-table-row-id="prj-001"]');
		await auditRouteDom(page, '/projects');

		await page.goto(target.url + 'projects/prj-001#project-tabs:team', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		await page.waitForSelector('#project-team [data-ashlar-table-row-id="emp-002"]', { visible: true });
		await auditRouteDom(page, '/projects/prj-001#project-tabs:team');

		await navSpa(page, '#main-sidebar a[href="/employees"]', '/employees');
		await page.waitForSelector('#employees-table [data-ashlar-table-row-id="emp-001"]');
		await auditRouteDom(page, '/employees');

		await page.goto(target.url + 'employees/emp-001#employee-tabs:projects', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		await page.waitForSelector('#employee-tabs [data-ashlar-panel="projects"]:not(.hidden)');
		await auditRouteDom(page, '/employees/emp-001#employee-tabs:projects');

		await navSpa(page, '#main-sidebar a[href="/reports"]', '/reports');
		await waitForReportsReady(page);
		for (const key of REPORT_KEYS) {
			await openReportTab(page, key);
			const rows = await page.$$eval(`#report-${key} tbody tr[data-ashlar-table-row-id]`, (els) => els.length);
			assert.equal(rows, seedSnap.rep.byKey[key].length, `Report ${key} row count mismatch`);
		}
		await auditRouteDom(page, '/reports');

		// Browser Back/Forward over #reports-tabs hash entries and route history
		await page.goBack();
		await page.waitForFunction(() => location.pathname === '/reports' && location.hash === '#reports-tabs:employee-workload');
		await page.waitForFunction(() => !document.querySelector('[data-ashlar-panel="employee-workload"]')?.classList.contains('hidden'));
		await page.goForward();
		await page.waitForFunction(() => location.pathname === '/reports' && location.hash === '#reports-tabs:low-stock');
		await page.waitForFunction(() => !document.querySelector('[data-ashlar-panel="low-stock"]')?.classList.contains('hidden'));

		// 404 fallback route (*) -> Return to Dashboard
		await page.goto(target.url + 'unknown-meridian-route', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await page.waitForSelector('#app-outlet [data-ashlar-empty-state="no-data"]');
		assert.match(await page.$eval('#app-outlet', (el) => el.textContent), /Page Not Found/);
		await auditRouteDom(page, '/unknown-meridian-route');
		await navSpa(page, '#app-outlet a[href="/"]', '/');
		await waitForDashboardReady(page);
		console.log('  [ok] All 16 routes + * fallback, 8 report tabs, Back/Forward, #hash, and ashlarDebug.verify passed');

		// 3. Scenario A (Precondition: fresh 990 baseline) — Rename cus-001
		const RENAMED_CUSTOMER = 'Nordic Steelworks Final E2E AB';
		await navSpa(page, '#main-sidebar a[href="/customers"]', '/customers');
		await page.waitForSelector('#customers-table [data-ashlar-table-row-id="cus-001"] a[href="#customer-modal:cus-001"]');
		await page.click('#customers-table [data-ashlar-table-row-id="cus-001"] a[href="#customer-modal:cus-001"]');
		await page.waitForFunction(() => {
			const m = document.getElementById('customer-modal');
			const f = m?.querySelector('#customer-form');
			return m?.open && f?.elements.id.value === 'cus-001';
		});
		await replace(page, '#customer-form [name="company_name"]', RENAMED_CUSTOMER);
		await page.click('#customer-form [type="submit"]');
		await page.waitForFunction(() => !document.getElementById('customer-modal')?.open);
		await settleAll(page);
		await dismissToasts(page);

		await page.waitForFunction((n) => document.querySelector('#customers-table [data-ashlar-table-row-id="cus-001"]')?.textContent.includes(n), {}, RENAMED_CUSTOMER);
		await navSpa(page, '#customers-table [data-ashlar-table-row-id="cus-001"] a[href="/customers/cus-001"]', '/customers/cus-001');
		assert.ok((await page.$eval('#app-outlet', (el) => el.textContent)).includes(RENAMED_CUSTOMER));

		await navSpa(page, '#main-sidebar a[href="/orders"]', '/orders');
		await page.waitForSelector('#orders-table [data-ashlar-table-row-id="ord-001"]');
		assert.ok((await page.$eval('#orders-table [data-ashlar-table-row-id="ord-001"]', (el) => el.textContent)).includes(RENAMED_CUSTOMER));
		await navSpa(page, '#orders-table [data-ashlar-table-row-id="ord-001"] a[href="/orders/ord-001"]', '/orders/ord-001');
		assert.ok((await page.$eval('#app-outlet', (el) => el.textContent)).includes(RENAMED_CUSTOMER));

		await navSpa(page, '#main-sidebar a[href="/payments"]', '/payments');
		await page.waitForSelector('#payments-table [data-ashlar-table-row-id="pay-001"]');
		assert.ok((await page.$eval('#payments-table [data-ashlar-table-row-id="pay-001"]', (el) => el.textContent)).includes(RENAMED_CUSTOMER));

		await navSpa(page, '#main-sidebar a[href="/projects"]', '/projects');
		await page.waitForSelector('#projects-table [data-ashlar-table-row-id="prj-001"]');
		assert.ok((await page.$eval('#projects-table [data-ashlar-table-row-id="prj-001"]', (el) => el.textContent)).includes(RENAMED_CUSTOMER));

		await navSpa(page, '#main-sidebar a[href="/"]', '/');
		await waitForDashboardReady(page);
		assert.ok((await page.$eval('#dashboard-top-customers [data-ashlar-table-row-id="cus-001"]', (el) => el.textContent)).includes(RENAMED_CUSTOMER));

		await navSpa(page, '#main-sidebar a[href="/reports"]', '/reports');
		await waitForReportsReady(page);
		await openReportTab(page, 'customer-sales');
		assert.ok((await page.$eval('#report-customer-sales [data-ashlar-table-row-id="cus-001"]', (el) => el.textContent)).includes(RENAMED_CUSTOMER));
		await openReportTab(page, 'receivables');
		assert.ok((await page.$eval('#report-receivables [data-ashlar-table-row-id="ord-001"]', (el) => el.textContent)).includes(RENAMED_CUSTOMER));
		console.log('  [ok] Scenario A (customer rename propagated across all 7 modules without reload)');

		// 4. Scenario B (Precondition: post-A cumulative state) — Edit itm-001 quantity 1 -> 2 on ord-001
		const preBState = await readAllStores(page);
		const preB = {
			ord001: preBState.datasets.orders.find((o) => o.id === 'ord-001'),
			ord001Items: preBState.datasets.order_items.filter((i) => i.order_id === 'ord-001').sort((a, b) => a.id.localeCompare(b.id)),
			ord001Payments: preBState.datasets.payments.filter((p) => p.order_id === 'ord-001'),
			itm001: preBState.datasets.order_items.find((i) => i.id === 'itm-001'),
			cus001: preBState.datasets.customers.find((c) => c.id === 'cus-001')
		};
		assert.equal(preB.itm001.quantity, 1, 'Scenario B precondition: itm-001 quantity must be 1');

		const expectedItemsB = preB.ord001Items.map((i) => (
			i.id === 'itm-001' ? { ...i, quantity: 2, line_total: computeLineTotal(2, i.unit_price, i.discount_pct) } : i
		));
		const expectedOrdB = computeOrderFinancials(preB.ord001, expectedItemsB, preB.ord001Payments);

		await page.goto(target.url + 'orders/ord-001/edit', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await waitForOrderEditorReady(page, preB.ord001Items.length);
		await replace(page, '#order-items-repeater [data-ashlar-repeater-item]:nth-child(1) input[name$="[quantity]"]', '2');

		await page.waitForFunction((exp) => {
			const vals = [...document.querySelectorAll('#order-form-summary [data-ashlar-stat-card] [data-ashlar-stat-value]')]
				.map((el) => Number(el.dataset.ashlarValue));
			return vals.length === 5 && exp.every((v, idx) => vals[idx] === v);
		}, {}, [expectedOrdB.subtotal, expectedOrdB.tax, expectedOrdB.total, expectedOrdB.paid_amount, expectedOrdB.outstanding_amount]);

		await page.click('#order-form button[type="submit"]');
		await waitForRoute(page, '/orders/ord-001');
		await settleAll(page);
		await dismissToasts(page);

		const kpisB = await page.$$eval('#order-kpis [data-ashlar-stat-card] [data-ashlar-stat-value]', (els) => els.map((el) => Number(el.dataset.ashlarValue)));
		assert.deepEqual(kpisB, [expectedOrdB.subtotal, expectedOrdB.tax, expectedOrdB.total, expectedOrdB.paid_amount, expectedOrdB.outstanding_amount]);

		const postBState = await readAllStores(page);
		const postBCus = postBState.datasets.customers.find((c) => c.id === 'cus-001');
		const postBOrd = postBState.datasets.orders.find((o) => o.id === 'ord-001');
		const postBDash = computeDashboardSnapshot(postBState.datasets, { today: postBState.today, topCustomersLimit: 8 });
		const postBRep = computeReportsSnapshot(postBState.datasets, { today: postBState.today });
		assert.equal(postBCus.total_ordered, round2(preB.cus001.total_ordered + (expectedOrdB.total - preB.ord001.total)));
		assert.equal(postBCus.open_receivables, round2(preB.cus001.open_receivables + (expectedOrdB.outstanding_amount - preB.ord001.outstanding_amount)));

		await navSpa(page, '#main-sidebar a[href="/"]', '/');
		await waitForDashboardReady(page);
		assert.equal(await page.$eval('#dashboard-kpi-order-value [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), postBDash.kpis.total_order_value);
		assert.equal(await page.$eval('#dashboard-kpi-receivables [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), postBDash.kpis.unpaid_receivables);

		await navSpa(page, '#main-sidebar a[href="/reports"]', '/reports');
		await waitForReportsReady(page);
		assert.equal(await page.$eval('#report-monthly-kpi-sales [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), postBDash.kpis.total_order_value);
		await openReportTab(page, 'receivables');
		assert.equal(await page.$eval('#report-receivables-kpi-outstanding [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), postBDash.kpis.unpaid_receivables);

		const postB = {
			ord001: postBOrd,
			prd001Revenue: postBRep.productSales.find((p) => p.id === 'prd-001').revenue
		};
		console.log('  [ok] Scenario B (order item qty update recalculated order, customer, Dashboard, and Reports)');

		// 5. Scenario C (Precondition: post-B cumulative state) — Product rename & sale_price change, historical price preserved
		const RENAMED_PRODUCT = 'Meridian Axis Controller X9';
		await page.goto(target.url + 'products#product-modal:prd-001', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await page.waitForFunction(() => {
			const m = document.getElementById('product-modal');
			const f = m?.querySelector('#product-form');
			return m?.open && f?.elements.id.value === 'prd-001' && f.elements.category_id.options.length > 1;
		});
		await replace(page, '#product-form [name="name"]', RENAMED_PRODUCT);
		await replace(page, '#product-form [name="sale_price"]', '25000');
		await page.click('#product-form [type="submit"]');
		await page.waitForFunction(() => !document.getElementById('product-modal')?.open);
		await settleAll(page);
		await dismissToasts(page);

		const prdRowText = await page.$eval('#products-table [data-ashlar-table-row-id="prd-001"]', (el) => el.textContent);
		assert.ok(prdRowText.includes(RENAMED_PRODUCT));
		await navSpa(page, '#products-table [data-ashlar-table-row-id="prd-001"] a[href="/products/prd-001"]', '/products/prd-001');
		assert.ok((await page.$eval('#product-detail', (el) => el.textContent)).includes(RENAMED_PRODUCT));
		assert.equal(await page.$eval('#product-kpis [data-ashlar-stat-card]:nth-child(1) [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), 25000);

		await page.goto(target.url + 'orders/ord-001', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		await page.waitForSelector('#order-line-items [data-ashlar-table-row-id="itm-001"]');
		const itm001Row = await page.$eval('#order-line-items [data-ashlar-table-row-id="itm-001"]', (el) => ({
			text: el.textContent,
			histPrice: Number(el.querySelector('[data-ashlar-label="Historical Unit Price"] [data-ashlar-value]')?.dataset.ashlarValue)
		}));
		assert.ok(itm001Row.text.includes(RENAMED_PRODUCT));
		assert.equal(itm001Row.histPrice, preB.itm001.unit_price, 'Historical unit_price on existing order item must remain preserved');

		const postCState = await readAllStores(page);
		assert.equal(postCState.datasets.orders.find((o) => o.id === 'ord-001').total, postB.ord001.total);
		const postCRep = computeReportsSnapshot(postCState.datasets, { today: postCState.today });
		assert.equal(postCRep.productSales.find((p) => p.id === 'prd-001').revenue, postB.prd001Revenue);

		await navSpa(page, '#main-sidebar a[href="/orders"]', '/orders');
		await navSpa(page, '#app-outlet a[href="/orders/new"]', '/orders/new');
		await waitForOrderEditorReady(page, 1);
		await page.select('#order-items-repeater [data-ashlar-repeater-item]:nth-child(1) select[name$="[product_id]"]', 'prd-001');
		assert.equal(await page.$eval('#order-items-repeater [data-ashlar-repeater-item]:nth-child(1) input[name$="[unit_price]"]', (el) => Number(el.value)), 25000);
		console.log('  [ok] Scenario C (product rename/price updated catalog + /orders/new while preserving historical unit_price)');

		// 6. Scenario D (Precondition: post-C cumulative state) — Overpayment block, Pending/Failed, Completed, Refunded, Delete
		const preDState = await readAllStores(page);
		const preD = {
			ord001: preDState.datasets.orders.find((o) => o.id === 'ord-001'),
			cus001: preDState.datasets.customers.find((c) => c.id === 'cus-001'),
			payments: preDState.datasets.payments,
			prePaymentIds: new Set(preDState.datasets.payments.map((p) => p.id))
		};
		const avail = computeOrderAvailableToPay(preD.ord001, preD.payments);
		assert.equal(preD.ord001.outstanding_amount, avail, 'Scenario D invariant: outstanding_amount must equal availableToPay');
		assert.ok(avail >= 25000, `Scenario D precondition: expected availableToPay >= 25000, got ${avail}`);

		await page.goto(target.url + 'payments?order_id=ord-001#payment-modal', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await waitForPaymentModalReady(page, 'new');
		await page.waitForFunction(() => document.getElementById('payment-order-id')?.value === 'ord-001');

		await replace(page, '#payment-amount', String(round2(avail + 100)));
		await page.click('#payment-form button[type="submit"]');
		await page.waitForSelector('[data-ashlar-validate-error="overpayment"]:not(.hidden)');
		assert.equal(await page.$eval('#payment-modal', (el) => el.open), true);
		await dismissToasts(page);
		await page.click('#payment-modal [data-ashlar-modal-close]');
		await page.waitForFunction(() => !document.getElementById('payment-modal')?.open);

		const createPaymentOnOrd1 = async (amount, status) => {
			const cur = await readAllStores(page);
			const nextNum = suggestNextPaymentNumber(cur.datasets.payments);
			await page.click('a[href="#payment-modal"]');
			await waitForPaymentModalReady(page, 'new');
			await page.select('#payment-order-id', 'ord-001');
			await replace(page, '#payment-number', nextNum);
			await replace(page, '#payment-amount', String(amount));
			await page.select('#payment-status', status);
			await page.click('#payment-form button[type="submit"]');
			await page.waitForFunction(() => !document.getElementById('payment-modal')?.open);
			await settleAll(page);
			await dismissToasts(page);
		};

		await createPaymentOnOrd1(10000, 'Pending');
		await createPaymentOnOrd1(5000, 'Failed');
		const afterNonSettled = await readAllStores(page);
		const pendingPay = afterNonSettled.datasets.payments.find((p) => !preD.prePaymentIds.has(p.id) && p.status === 'Pending');
		const failedPay = afterNonSettled.datasets.payments.find((p) => !preD.prePaymentIds.has(p.id) && p.status === 'Failed');
		assert.ok(pendingPay && failedPay, 'Pending and Failed payments must be persisted');
		assert.equal(afterNonSettled.datasets.orders.find((o) => o.id === 'ord-001').paid_amount, preD.ord001.paid_amount);
		assert.equal(afterNonSettled.datasets.orders.find((o) => o.id === 'ord-001').outstanding_amount, preD.ord001.outstanding_amount);
		assert.equal(afterNonSettled.datasets.customers.find((c) => c.id === 'cus-001').open_receivables, preD.cus001.open_receivables);

		await createPaymentOnOrd1(15000, 'Completed');
		const afterComp = await readAllStores(page);
		const completedPay = afterComp.datasets.payments.find((p) => !preD.prePaymentIds.has(p.id) && p.status === 'Completed');
		assert.ok(completedPay, 'Completed payment must be persisted');
		assert.equal(afterComp.datasets.orders.find((o) => o.id === 'ord-001').paid_amount, round2(preD.ord001.paid_amount + 15000));
		assert.equal(afterComp.datasets.orders.find((o) => o.id === 'ord-001').outstanding_amount, round2(preD.ord001.outstanding_amount - 15000));
		assert.equal(afterComp.datasets.customers.find((c) => c.id === 'cus-001').total_paid, round2(preD.cus001.total_paid + 15000));
		assert.equal(afterComp.datasets.customers.find((c) => c.id === 'cus-001').open_receivables, round2(preD.cus001.open_receivables - 15000));

		const compDash = computeDashboardSnapshot(afterComp.datasets, { today: afterComp.today, topCustomersLimit: 8 });
		await navSpa(page, '#main-sidebar a[href="/"]', '/');
		await waitForDashboardReady(page);
		assert.equal(await page.$eval('#dashboard-kpi-collected [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), compDash.kpis.collected_funds);
		assert.equal(await page.$eval('#dashboard-kpi-receivables [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), compDash.kpis.unpaid_receivables);

		await navSpa(page, '#main-sidebar a[href="/reports"]', '/reports');
		await waitForReportsReady(page);
		assert.equal(await page.$eval('#report-monthly-kpi-collected [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), compDash.kpis.collected_funds);
		await openReportTab(page, 'receivables');
		assert.equal(await page.$eval('#report-receivables-kpi-outstanding [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), compDash.kpis.unpaid_receivables);

		// Mark Completed payment Refunded via Two-Element confirm
		await page.goto(target.url + 'payments/' + completedPay.id, { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		const refundSel = '[data-meridian-payment-status="Refunded"]';
		await page.waitForSelector(refundSel);
		await page.click(refundSel);
		await page.click(refundSel);
		await page.waitForFunction((id) => document.getElementById('meridian_payments').ashlarDataStore.getById(id).then((r) => r?.status === 'Refunded'), {}, completedPay.id);
		await settleAll(page);
		await dismissToasts(page);

		const afterRefund = await readAllStores(page);
		assert.equal(afterRefund.datasets.orders.find((o) => o.id === 'ord-001').paid_amount, preD.ord001.paid_amount);
		assert.equal(afterRefund.datasets.orders.find((o) => o.id === 'ord-001').outstanding_amount, preD.ord001.outstanding_amount);
		assert.equal(afterRefund.datasets.orders.find((o) => o.id === 'ord-001').refunded_amount, round2(preD.ord001.refunded_amount + 15000));

		// Delete Failed payment via Two-Element row confirm
		await navSpa(page, '#main-sidebar a[href="/payments"]', '/payments');
		const failRowSel = `#payments-table [data-ashlar-table-row-id="${failedPay.id}"]`;
		await page.waitForSelector(failRowSel);
		await page.click(failRowSel + ' [data-ashlar-confirm-idle]');
		await page.click(failRowSel + ' [data-ashlar-confirm-active]');
		await page.waitForFunction((id) => document.getElementById('meridian_payments').ashlarDataStore.getById(id).then((r) => r === null), {}, failedPay.id);
		await settleAll(page);
		await dismissToasts(page);
		console.log('  [ok] Scenario D (overpayment blocked, Pending/Failed excluded, Completed rollup, Refunded restore, Failed deleted)');

		// 7. Scenario E (Precondition: post-D cumulative state) — Task reassignment & completion
		const preEState = await readAllStores(page);
		const preETsk7 = preEState.datasets.tasks.find((t) => t.id === 'tsk-007');
		const preETsk8 = preEState.datasets.tasks.find((t) => t.id === 'tsk-008');
		assert.ok(preETsk7 && preETsk7.project_id === 'prj-001' && preETsk7.status !== 'Completed' && preETsk7.assignee_id === 'emp-004', 'Scenario E precondition failed for tsk-007');
		assert.ok(preETsk8 && preETsk8.project_id === 'prj-001' && preETsk8.status !== 'Completed' && preETsk8.assignee_id === 'emp-004', 'Scenario E precondition failed for tsk-008');

		await page.goto(target.url + 'projects/prj-001', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		await page.waitForSelector('#project-tasks [data-ashlar-table-row-id="tsk-008"] a[href="#task-modal:tsk-008"]');
		await page.click('#project-tasks [data-ashlar-table-row-id="tsk-008"] a[href="#task-modal:tsk-008"]');
		await page.waitForFunction(() => {
			const m = document.getElementById('task-modal');
			const f = m?.querySelector('#task-form');
			return m?.open && f?.elements.id.value === 'tsk-008' && f.elements.assignee_id.options.length > 1;
		});
		await page.select('#task-assignee-id', 'emp-012');
		await page.click('#task-form button[type="submit"]');
		await page.waitForFunction(() => !document.getElementById('task-modal')?.open);
		await settleAll(page);
		await dismissToasts(page);

		await page.select('#project-tasks [data-ashlar-table-row-id="tsk-007"] [data-meridian-task-status="tsk-007"]', 'Completed');
		await settleAll(page);
		await dismissToasts(page);

		const postEState = await readAllStores(page);
		const expPrj1 = calculateProjectProgress(postEState.datasets.tasks.filter((t) => t.project_id === 'prj-001'));
		const expEmp4 = calculateEmployeeWorkload('emp-004', postEState.datasets.tasks.filter((t) => t.assignee_id === 'emp-004'), postEState.datasets.projects);
		const expEmp12 = calculateEmployeeWorkload('emp-012', postEState.datasets.tasks.filter((t) => t.assignee_id === 'emp-012'), postEState.datasets.projects);

		const actualPrj1 = postEState.datasets.projects.find((p) => p.id === 'prj-001');
		const actualEmp4 = postEState.datasets.employees.find((e) => e.id === 'emp-004');
		const actualEmp12 = postEState.datasets.employees.find((e) => e.id === 'emp-012');
		assert.equal(actualPrj1.progress, expPrj1.progress);
		assert.equal(actualPrj1.completed_tasks_count, expPrj1.completed_tasks_count);
		assert.equal(actualEmp4.active_tasks_count, expEmp4.active_tasks_count);
		assert.equal(actualEmp4.workload_level, expEmp4.workload_level);
		assert.equal(actualEmp12.active_tasks_count, expEmp12.active_tasks_count);
		assert.equal(actualEmp12.workload_level, expEmp12.workload_level);
		assert.equal(await page.$eval('[data-meridian-project-progress-ring]', (el) => el.getAttribute('aria-valuenow')), String(expPrj1.progress));

		await page.goto(target.url + 'employees/emp-012', { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		assert.equal(await page.$eval('#employee-kpis [data-ashlar-stat-card]:nth-child(1) [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), expEmp12.active_tasks_count);

		const postEDash = computeDashboardSnapshot(postEState.datasets, { today: postEState.today, topCustomersLimit: 8 });
		const postERep = computeReportsSnapshot(postEState.datasets, { today: postEState.today });
		await navSpa(page, '#main-sidebar a[href="/"]', '/');
		await waitForDashboardReady(page);
		assert.equal(await page.$eval('#dashboard-kpi-completed-tasks [data-ashlar-stat="tasks"]', (el) => Number(el.textContent.replace(/,/g, ''))), postEDash.kpis.completed_tasks_count);
		assert.equal(await page.$eval('#dashboard-portfolio-ring', (el) => el.getAttribute('aria-valuenow')), String(postEDash.kpis.tasks_completion_pct));

		await navSpa(page, '#main-sidebar a[href="/reports"]', '/reports');
		await waitForReportsReady(page);
		await openReportTab(page, 'project-status');
		assert.ok((await page.$eval('#report-project-status [data-ashlar-table-row-id="prj-001"]', (el) => el.textContent)).includes(String(expPrj1.progress)));
		await openReportTab(page, 'employee-workload');
		assert.ok((await page.$eval('#report-employee-workload [data-ashlar-table-row-id="emp-012"]', (el) => el.textContent)).includes(expEmp12.workload_level));
		console.log('  [ok] Scenario E (task reassignment & completion synced project progress, employee workload, Dashboard, and Reports)');

		// 8. Scenario F (Precondition: cumulative post-A..E) — Full reload persistence with 0 network fetches
		const postESnap = { ...postEState, dash: postEDash, rep: postERep };
		jsonFetches = 0;
		await page.reload({ waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		await waitForReportsReady(page);

		assert.equal(jsonFetches, 0, `Expected 0 data/*.json fetches on reload (stale="never"), got ${jsonFetches}`);
		const reloaded = await readAllStores(page);
		const reloadedDash = computeDashboardSnapshot(reloaded.datasets, { today: reloaded.today, topCustomersLimit: 8 });
		assert.deepEqual(reloaded.counts, postESnap.counts);
		assert.equal(reloaded.datasets.customers.find((c) => c.id === 'cus-001').company_name, RENAMED_CUSTOMER);
		assert.equal(reloaded.datasets.orders.find((o) => o.id === 'ord-001').total, postB.ord001.total);
		assert.equal(reloaded.datasets.products.find((p) => p.id === 'prd-001').sale_price, 25000);
		assert.equal(reloaded.datasets.order_items.find((i) => i.id === 'itm-001').unit_price, preB.itm001.unit_price);
		assert.equal(reloaded.datasets.payments.find((p) => p.id === pendingPay.id).status, 'Pending');
		assert.equal(reloaded.datasets.payments.find((p) => p.id === completedPay.id).status, 'Refunded');
		assert.equal(reloaded.datasets.projects.find((p) => p.id === 'prj-001').progress, expPrj1.progress);
		assert.equal(reloaded.datasets.employees.find((e) => e.id === 'emp-004').active_tasks_count, expEmp4.active_tasks_count);
		assert.equal(reloaded.datasets.employees.find((e) => e.id === 'emp-012').active_tasks_count, expEmp12.active_tasks_count);
		assert.equal(reloadedDash.kpis.total_order_value, postESnap.dash.kpis.total_order_value);
		assert.equal(await page.$eval('#report-monthly-kpi-sales [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), postESnap.dash.kpis.total_order_value);
		await navSpa(page, '#main-sidebar a[href="/"]', '/');
		await waitForDashboardReady(page);
		assert.equal(await page.$eval('#dashboard-kpi-order-value [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), postESnap.dash.kpis.total_order_value);
		console.log('  [ok] Scenario F (all cumulative mutations survived reload with 0 data/*.json fetches)');

		// 9. Responsive mobile (390x844) drawer + scrim audit, then restore desktop (1440x900)
		await page.setViewport({ width: 390, height: 844 });
		await waitForAnimationsDone(page);
		const mobInit = await page.evaluate(() => {
			const sb = document.getElementById('main-sidebar');
			const btn = document.querySelector('.menu-toggle');
			const scrim = document.querySelector('.app-scrim');
			return {
				toggle: sb?.getAttribute('data-ashlar-toggle'),
				btnDisplay: btn ? getComputedStyle(btn).display : 'none',
				scrimDisplay: scrim ? getComputedStyle(scrim).display : 'none',
				scrimPE: scrim ? getComputedStyle(scrim).pointerEvents : 'none'
			};
		});
		assert.notEqual(mobInit.btnDisplay, 'none', 'Mobile menu toggle must be visible at 390x844');
		assert.equal(mobInit.toggle, 'open', 'Authored #main-sidebar starts open before first mobile scrim dismiss');
		assert.equal(mobInit.scrimDisplay, 'block');
		assert.equal(mobInit.scrimPE, 'auto');

		// Click exposed right side of scrim outside the 232px sidebar drawer
		await page.mouse.click(320, 400);
		await page.waitForFunction(() => document.getElementById('main-sidebar')?.getAttribute('data-ashlar-toggle') === 'close');
		await page.click('.menu-toggle');
		await page.waitForFunction(() => document.getElementById('main-sidebar')?.getAttribute('data-ashlar-toggle') === 'open');
		await page.mouse.click(320, 400);
		await page.waitForFunction(() => document.getElementById('main-sidebar')?.getAttribute('data-ashlar-toggle') === 'close');
		await page.click('.menu-toggle');
		await page.waitForFunction(() => document.getElementById('main-sidebar')?.getAttribute('data-ashlar-toggle') === 'open');
		await page.click('#main-sidebar a[href="/customers"]');
		await page.waitForFunction(() => location.pathname === '/customers' && document.getElementById('main-sidebar')?.getAttribute('data-ashlar-toggle') === 'close');

		await page.setViewport({ width: 1440, height: 900 });
		await page.click('.menu-toggle');
		await page.waitForFunction(() => document.getElementById('main-sidebar')?.getAttribute('data-ashlar-toggle') === 'open');
		await waitForAnimationsDone(page);
		console.log('  [ok] Mobile (390x844) scrim, toggle, and auto-dismiss on navigation verified');

		// 10. Demo Reset & post-reset reload persistence
		await dismissToasts(page);
		jsonFetches = 0;
		await page.click('#app-header a[href="#reset-demo-modal"]');
		await page.waitForFunction(() => document.getElementById('reset-demo-modal')?.open);
		await page.click('#confirm-reset-demo-btn');
		await page.waitForFunction(() => !document.getElementById('reset-demo-modal')?.open, { timeout: 10000 });
		await waitForDataLayerReady(page);
		await settleAll(page);

		assert.equal(jsonFetches, 10, `Expected 10 data/*.json fetches during Demo Reset, got ${jsonFetches}`);
		const resetState = await readAllStores(page);
		assert.deepEqual(resetState.counts, seedSnap.counts);
		assert.equal(resetState.datasets.customers.find((c) => c.id === 'cus-001').company_name, 'Nordic Steelworks Logistics AB');
		assert.equal(resetState.datasets.products.find((p) => p.id === 'prd-001').sale_price, 18500);
		assert.equal(resetState.datasets.projects.find((p) => p.id === 'prj-001').progress, 75);

		await navSpa(page, '#main-sidebar a[href="/"]', '/');
		await waitForDashboardReady(page);
		assert.equal(await page.$eval('#dashboard-kpi-order-value [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), seedSnap.dash.kpis.total_order_value);
		await navSpa(page, '#main-sidebar a[href="/reports"]', '/reports');
		await waitForReportsReady(page);
		assert.equal(await page.$eval('#report-monthly-kpi-sales [data-ashlar-stat-value]', (el) => Number(el.dataset.ashlarValue)), seedSnap.dash.kpis.total_order_value);

		jsonFetches = 0;
		await page.reload({ waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await settleAll(page);
		assert.equal(jsonFetches, 0, 'Expected 0 data/*.json fetches on post-reset reload');
		assert.deepEqual((await readAllStores(page)).counts, seedSnap.counts);
		console.log('  [ok] Demo Reset restored exact 990 baseline and survived reload (0 fetches)');

		// 11. Zero errors and zero warnings across entire E2E run
		assert.deepEqual(consoleErrors, [], 'Unexpected console.error:\n' + consoleErrors.join('\n'));
		assert.deepEqual(consoleWarnings, [], 'Unexpected console.warn:\n' + consoleWarnings.join('\n'));
		assert.deepEqual(pageErrors, [], 'Unexpected pageerror:\n' + pageErrors.join('\n'));
		assert.deepEqual(httpErrors, [], 'Unexpected HTTP >=400:\n' + httpErrors.join('\n'));
		console.log('[phase-11-final] PASS');
	} finally {
		await page?.close().catch(() => {});
		await browser.close();
		await target.close();
	}
}

run().catch((err) => {
	console.error('[phase-11-final] FAILED:', err);
	process.exitCode = 1;
});
