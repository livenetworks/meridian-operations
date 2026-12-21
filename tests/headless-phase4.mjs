import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launchDemo, waitForDataLayerReady } from './headless-helpers.mjs';

const seed = (name) => JSON.parse(readFileSync(new URL('../data/' + name + '.json', import.meta.url)));
const productsSeed = seed('products');
const categoriesSeed = seed('product_categories');
const orderItemsSeed = seed('order_items');
const ordersSeed = seed('orders');

const prd001 = productsSeed.find((p) => p.id === 'prd-001');
const prd003 = productsSeed.find((p) => p.id === 'prd-003');
const usedProductIds = new Set(orderItemsSeed.map((i) => i.product_id));
const unlinkedPrd = productsSeed.find((p) => !usedProductIds.has(p.id));
const cat001 = categoriesSeed.find((c) => c.id === 'cat-001');
const cat002 = categoriesSeed.find((c) => c.id === 'cat-002');
const prd001Items = orderItemsSeed.filter((i) => i.product_id === prd001.id);
const ord001Seed = ordersSeed.find((o) => o.id === 'ord-001');
const itm001Seed = orderItemsSeed.find((i) => i.id === 'itm-001');

const pRow = (id) => '#products-table [data-ashlar-table-row-id="' + id + '"]';
const cRow = (id) => '#categories-table [data-ashlar-table-row-id="' + id + '"]';
const pField = (name) => '#product-form [name="' + name + '"]';
const cField = (name) => '#category-form [name="' + name + '"]';

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

async function record(page, entity, id) {
	return page.evaluate((scope, key) =>
		document.getElementById('meridian_' + scope).ashlarDataStore.getById(key), entity, id);
}

async function replace(page, selector, text) {
	await page.click(selector);
	await page.keyboard.down('Control');
	await page.keyboard.press('a');
	await page.keyboard.up('Control');
	await page.keyboard.press('Backspace');
	await page.keyboard.type(text);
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

async function waitForModal(page, modalId, formId, id, nameField, expectedName, extraCheck) {
	const mode = id ? 'edit' : 'new';
	await page.waitForFunction((mId, fId, expectedId, nField, name, expectedMode) => {
		const modal = document.getElementById(mId);
		const form = modal?.querySelector(':scope > #' + fId);
		return Boolean(
			modal?.open &&
			modal.dataset.ashlarModalMode === expectedMode &&
			form &&
			form.elements.id.value === expectedId &&
			form.elements[nField].value === name
		);
	}, {}, modalId, formId, id, nameField, expectedName, mode);
	if (extraCheck) await extraCheck();
}

async function saveModal(page, modalId, formId) {
	await page.click('#' + formId + ' [type="submit"]');
	await page.waitForFunction((mId) => !document.getElementById(mId).open && !location.hash.includes(mId), {}, modalId);
	await waitForDataLayerReady(page);
}

async function coldLinksAndHashRestore(page, base) {
	await page.goto(base + 'products#product-modal:' + prd003.id, { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await waitForModal(page, 'product-modal', 'product-form', prd003.id, 'name', prd003.name, async () => {
		await page.waitForFunction((catId) =>
			document.querySelector('#product-form [name="category_id"]')?.value === catId, {}, prd003.category_id);
	});
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !document.querySelector('#product-modal[open]') && !location.hash.includes('product-modal'));
	console.log('  [ok] Cold direct edit link (#product-modal:' + prd003.id + ') populates fields and category select');

	const expectedCat2 = productsSeed.filter((p) => p.category_id === cat002.id).length;
	await page.goto('about:blank', { waitUntil: 'domcontentloaded' });
	await page.goto(base + 'products#products-category:category_id%3A' + cat002.id, { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForFunction((count, catId) =>
		decodeURIComponent(location.hash).includes('products-category') &&
		decodeURIComponent(location.hash).includes(catId) &&
		document.querySelector('#products-table [data-ashlar-table-filtered]')?.textContent.trim() === String(count),
	{}, expectedCat2, cat002.id);
	const hashAfter = decodeURIComponent(new URL(page.url()).hash);
	assert.ok(hashAfter.includes('products-category') && hashAfter.includes(cat002.id), hashAfter);
	await page.click('[data-ashlar-panel="catalog"] [data-ashlar-table-clear]');
	await page.waitForFunction((total) =>
		!location.hash.includes('products-category') &&
		document.querySelectorAll('#products-table tbody [data-ashlar-table-row-id]').length === total,
	{}, productsSeed.length);
	console.log('  [ok] Cold reload with hashed category filter preserved hash and filtered rows (' + expectedCat2 + ')');
}

async function catalogFiltersAndSort(page) {
	assert.equal(await page.$eval('#products-table [data-ashlar-table-total]', (el) => el.textContent.trim()), String(productsSeed.length));

	for (const [key, value] of [
		['stock_state', 'low_stock'],
		['stock_state', 'out_of_stock'],
		['status', 'Inactive'],
		['status', 'Discontinued']
	]) {
		const expected = productsSeed.filter((p) => p[key] === value).length;
		await filter(page, key, value);
		await page.waitForFunction((n) =>
			document.querySelector('#products-table [data-ashlar-table-filtered]')?.textContent.trim() === String(n),
		{}, expected);
		await page.click('[data-ashlar-panel="catalog"] [data-ashlar-table-clear]');
		await page.waitForFunction((n) =>
			document.querySelectorAll('#products-table tbody [data-ashlar-table-row-id]').length === n,
		{}, productsSeed.length);
	}

	await page.click('[data-ashlar-sort-field="sale_price"] [data-ashlar-sort-dir="asc"]');
	const byPrice = [...productsSeed].sort((a, b) => a.sale_price - b.sale_price);
	await page.waitForFunction((id) =>
		document.querySelector('#products-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byPrice[0].id);

	await page.click('[data-ashlar-sort-field="stock_qty"] [data-ashlar-sort-dir="asc"]');
	const byStock = [...productsSeed].sort((a, b) => a.stock_qty - b.stock_qty);
	await page.waitForFunction((id) =>
		document.querySelector('#products-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byStock[0].id);

	await replace(page, '#product-search', prd001.sku.toLowerCase());
	await page.waitForFunction((id) => {
		const rows = document.querySelectorAll('#products-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === id;
	}, {}, prd001.id);

	await replace(page, '#product-search', 'no-such-sku-9999');
	await page.waitForSelector('#products-table [data-ashlar-empty-state="no-results"]', { visible: true });
	await page.click('#products-table [data-ashlar-table-clear]');
	await page.waitForSelector(pRow(prd001.id));
	console.log('  [ok] Catalog filters (low/out of stock, Inactive/Discontinued), sorting, SKU search, empty state and Clear');
}

async function categoriesCrud(page) {
	await page.click('a[href="#products-tabs:categories"]');
	await page.waitForSelector(cRow(cat001.id), { visible: true });
	assert.equal(await page.$eval('#categories-table [data-ashlar-table-total]', (el) => el.textContent.trim()), String(categoriesSeed.length));
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector(cRow(cat001.id), { visible: true });

	// Create cat-009 and test duplicate category name/code rejection
	await page.click('[data-ashlar-panel="categories"] a[href="#category-modal"]');
	await waitForModal(page, 'category-modal', 'category-form', '', 'name', '');
	await replace(page, cField('name'), cat001.name.toLowerCase());
	await replace(page, cField('code'), cat001.code.toLowerCase());
	await page.click('#category-form [type="submit"]');
	await page.waitForSelector('#category-form [data-ashlar-validate-error="name_taken"]:not(.hidden)');
	await page.waitForSelector('#category-form [data-ashlar-validate-error="code_taken"]:not(.hidden)');
	assert.equal(await page.$eval('#category-modal', (el) => el.open), true);

	await replace(page, cField('name'), 'Modular Drives');
	await page.waitForSelector('#category-form [data-ashlar-validate-error="name_taken"].hidden');
	await replace(page, cField('code'), 'MDR');
	await page.waitForSelector('#category-form [data-ashlar-validate-error="code_taken"].hidden');
	await replace(page, cField('description'), 'Variable frequency drives and gearboxes.');
	await saveModal(page, 'category-modal', 'category-form');
	await page.waitForSelector(cRow('cat-009'), { visible: true });

	// Create temporary empty cat-010 and delete it, while verifying cat-001 (with products) is blocked
	await page.click('[data-ashlar-panel="categories"] a[href="#category-modal"]');
	await waitForModal(page, 'category-modal', 'category-form', '', 'name', '');
	await replace(page, cField('name'), 'Temporary Category');
	await replace(page, cField('code'), 'TMP');
	await saveModal(page, 'category-modal', 'category-form');
	await page.waitForSelector(cRow('cat-010'), { visible: true });

	await replace(page, '#category-search', cat001.id);
	await page.waitForFunction((id) => {
		const rows = document.querySelectorAll('#categories-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === id;
	}, {}, cat001.id);
	const cat1Del = cRow(cat001.id) + ' [data-ashlar-confirm]';
	const beforeToasts = await page.$$eval('[data-ashlar-toast-item]', (els) => els.filter((e) => e.textContent.includes('contains products')).length);
	await page.click(cat1Del);
	await page.waitForSelector(cat1Del + ' [data-ashlar-confirm-active]', { visible: true });
	await page.click(cat1Del);
	await page.waitForFunction((prev) =>
		[...document.querySelectorAll('[data-ashlar-toast-item]')].filter((e) => e.textContent.includes('contains products')).length > prev,
	{}, beforeToasts);
	assert.ok(await record(page, 'product_categories', cat001.id));

	await replace(page, '#category-search', 'cat-010');
	await page.waitForFunction(() => {
		const rows = document.querySelectorAll('#categories-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === 'cat-010';
	});
	const cat10Del = cRow('cat-010') + ' [data-ashlar-confirm]';
	await page.click(cat10Del);
	await page.waitForSelector(cat10Del + ' [data-ashlar-confirm-active]', { visible: true });
	await page.click(cat10Del);
	await page.waitForSelector(cRow('cat-010'), { hidden: true });
	assert.equal(await record(page, 'product_categories', 'cat-010'), null);
	await page.click('[data-ashlar-panel="categories"] [data-ashlar-table-clear]');
	await page.waitForSelector(cRow('cat-009'), { visible: true });
	console.log('  [ok] Categories tab reload, CRUD, duplicate name/code rejection, blocked non-empty delete and allowed empty delete');
}

async function productsCrudAndValidation(page) {
	await page.click('a[href="#products-tabs:catalog"]');
	await page.waitForSelector(pRow(prd001.id), { visible: true });

	// Verify New modal has no leaked category_id and includes newly created cat-009
	await page.click('#app-outlet a[href="#product-modal"]');
	await waitForModal(page, 'product-modal', 'product-form', '', 'name', '');
	assert.equal(await page.$eval(pField('category_id'), (el) => el.value), '');
	assert.ok(await page.$('#product-category-id option[value="cat-009"]'));

	const draftName = 'Helios Servo Inverter 900';
	await replace(page, pField('name'), draftName);
	await replace(page, pField('sku'), '  ' + prd001.sku.toLowerCase() + '  ');
	await page.select(pField('category_id'), 'cat-009');
	await replace(page, pField('sale_price'), '1250');
	await replace(page, pField('cost_price'), '850');
	await replace(page, pField('stock_qty'), '4');
	await replace(page, pField('min_stock_qty'), '10');

	// Duplicate SKU must block submit AND preserve the autosave draft across reload
	await page.click('#product-form [type="submit"]');
	await page.waitForSelector('#product-form [data-ashlar-validate-error="sku_taken"]:not(.hidden)');
	assert.equal(await page.$eval(pField('sku'), (el) => el.getAttribute('aria-invalid')), 'true');
	const draftKey = await page.$eval('#product-form', (el) => el.ashlarAutosave.key);
	assert.equal(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), draftKey))?.name, draftName);

	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await waitForModal(page, 'product-modal', 'product-form', '', 'name', draftName);

	// Negative stock_qty and sale_price must be rejected by validation
	await replace(page, pField('stock_qty'), '-5');
	await replace(page, pField('sale_price'), '-10');
	await page.click('#product-form [type="submit"]');
	assert.ok(await page.$eval(pField('stock_qty'), (el) => el.validity.rangeUnderflow));
	assert.ok(await page.$eval(pField('sale_price'), (el) => el.validity.rangeUnderflow));

	// Fix SKU and numeric fields -> creates prd-086 as low_stock in cat-009
	await replace(page, pField('sku'), 'MRD-MDR-9001');
	await page.waitForSelector('#product-form [data-ashlar-validate-error="sku_taken"].hidden');
	await replace(page, pField('sale_price'), '1250.50');
	await replace(page, pField('stock_qty'), '4');
	await page.select(pField('category_id'), 'cat-009');
	await saveModal(page, 'product-modal', 'product-form');

	await page.waitForSelector(pRow('prd-086'));
	const created = await record(page, 'products', 'prd-086');
	assert.equal(created.name, draftName);
	assert.equal(created.sku, 'MRD-MDR-9001');
	assert.equal(created.category_id, 'cat-009');
	assert.equal(created.stock_state, 'low_stock');
	assert.equal((await record(page, 'product_categories', 'cat-009')).products_count, 1);
	assert.equal(await page.evaluate((k) => localStorage.getItem(k), draftKey), null);

	// Update prd-086 stock_qty to 0 -> out_of_stock badge
	await replace(page, '#product-search', 'prd-086');
	await page.waitForFunction(() => {
		const rows = document.querySelectorAll('#products-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === 'prd-086';
	});
	await page.click(pRow('prd-086') + ' a[href="#product-modal:prd-086"]');
	await waitForModal(page, 'product-modal', 'product-form', 'prd-086', 'name', draftName);
	await replace(page, pField('stock_qty'), '0');
	await saveModal(page, 'product-modal', 'product-form');
	await page.waitForFunction(() =>
		document.querySelector('#products-table [data-ashlar-table-row-id="prd-086"] .badge.error')?.textContent.trim() === 'Out of Stock');
	assert.equal((await record(page, 'products', 'prd-086')).stock_state, 'out_of_stock');
	await page.click('[data-ashlar-panel="catalog"] [data-ashlar-table-clear]');
	await page.waitForSelector(pRow(prd001.id), { visible: true });
	console.log('  [ok] Product CRUD, duplicate SKU + autosave preservation, negative blocking, and stock_state transitions');
}

async function detailAndScenarioC(page) {
	await replace(page, '#product-search', prd001.id);
	await page.waitForFunction((id) => {
		const rows = document.querySelectorAll('#products-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === id;
	}, {}, prd001.id);
	await route(page, pRow(prd001.id) + ' a[href="/products/' + prd001.id + '"]', '/products/' + prd001.id);
	await page.waitForFunction((name) => document.getElementById('product-tabs')?.innerText.includes(name), {}, prd001.name);

	const expectedMargin = round2(prd001.sale_price - prd001.cost_price);
	const kpiVals = await page.$$eval('#product-kpis [data-ashlar-stat-card] [data-ashlar-stat-value]',
		(els) => els.map((el) => Number(el.dataset.ashlarValue)));
	assert.deepEqual(kpiVals, [prd001.sale_price, prd001.cost_price, expectedMargin, prd001.stock_qty]);

	await page.click('a[href="#product-tabs:orders"]');
	await page.waitForSelector('#product-orders [data-ashlar-table-row-id]', { visible: true });
	const itemIds = await page.$$eval('#product-orders [data-ashlar-table-row-id]', (els) => els.map((el) => el.dataset.ashlarTableRowId));
	assert.deepEqual(itemIds.sort(), prd001Items.map((i) => i.id).sort());
	const histPrice = await page.$eval('#product-orders [data-ashlar-table-row-id="itm-001"] [data-ashlar-label="Historical unit price"] [data-ashlar-value]',
		(el) => Number(el.dataset.ashlarValue));
	assert.equal(histPrice, itm001Seed.unit_price);

	// Scenario C: rename prd-001 and raise sale_price without reloading
	const renamed = 'MeridianPro Palletizer X950';
	const nextSalePrice = 19950;
	await page.click('#app-outlet a[href="#product-modal:' + prd001.id + '"]');
	await waitForModal(page, 'product-modal', 'product-form', prd001.id, 'name', prd001.name);
	await replace(page, pField('name'), renamed);
	await replace(page, pField('sale_price'), String(nextSalePrice));
	await saveModal(page, 'product-modal', 'product-form');

	await page.waitForFunction((name) => document.getElementById('product-detail')?.innerText.includes(name), {}, renamed);
	const updatedMargin = round2(nextSalePrice - prd001.cost_price);
	const updatedKpis = await page.$$eval('#product-kpis [data-ashlar-stat-card] [data-ashlar-stat-value]',
		(els) => els.map((el) => Number(el.dataset.ashlarValue)));
	assert.deepEqual(updatedKpis, [nextSalePrice, prd001.cost_price, updatedMargin, prd001.stock_qty]);

	// Historical unit price on itm-001 and ord-001 total must remain untouched while presenter updates product_name
	const afterItm = await record(page, 'order_items', 'itm-001');
	const afterOrd = await record(page, 'orders', 'ord-001');
	assert.equal(afterItm.product_name, renamed);
	assert.equal(afterItm.unit_price, itm001Seed.unit_price);
	assert.equal(afterOrd.total, ord001Seed.total);

	await page.click('a[href="#product-tabs:activity"]');
	await page.waitForSelector('#product-activity [data-ashlar-table-row-id]', { visible: true });
	console.log('  [ok] Detail KPIs, Order History historical unit prices, Activity tab and Scenario C verified');
}

async function deleteProtectionAndIsolation(page, base) {
	await route(page, '#main-sidebar a[href="/products"]', '/products');
	await page.waitForSelector(pRow(prd001.id));

	// Linked product delete must be blocked
	await replace(page, '#product-search', prd001.id);
	await page.waitForFunction((id) => {
		const rows = document.querySelectorAll('#products-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === id;
	}, {}, prd001.id);
	const beforeBlocked = await page.$$eval('[data-ashlar-toast-item]', (els) => els.filter((e) => e.textContent.includes('existing order items')).length);
	const del1 = pRow(prd001.id) + ' [data-ashlar-confirm]';
	await page.click(del1);
	await page.waitForSelector(del1 + ' [data-ashlar-confirm-active]', { visible: true });
	await page.click(del1);
	await page.waitForFunction((prev) =>
		[...document.querySelectorAll('[data-ashlar-toast-item]')].filter((e) => e.textContent.includes('existing order items')).length > prev,
	{}, beforeBlocked);
	assert.ok(await record(page, 'products', prd001.id));

	// Unlinked product delete must succeed and persist across reload
	await replace(page, '#product-search', unlinkedPrd.id);
	await page.waitForFunction((id) => {
		const rows = document.querySelectorAll('#products-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === id;
	}, {}, unlinkedPrd.id);
	const del2 = pRow(unlinkedPrd.id) + ' [data-ashlar-confirm]';
	await page.click(del2);
	await page.waitForSelector(del2 + ' [data-ashlar-confirm-active]', { visible: true });
	await page.click(del2);
	await page.waitForSelector(pRow(unlinkedPrd.id), { hidden: true });

	await page.goto(base + 'products/' + unlinkedPrd.id, { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('#product-missing', { visible: true });
	assert.equal(await page.$('#product-tabs'), null);

	// Product hash cannot mount product modals on /customers
	await route(page, '#main-sidebar a[href="/customers"]', '/customers');
	await page.evaluate(() => { location.hash = 'product-modal:prd-001'; });
	await page.waitForFunction(() => location.hash === '#product-modal:prd-001');
	assert.equal(await page.$('#product-modal, #category-modal, #product-dict'), null);
	console.log('  [ok] Product delete protection, unlinked removal reload check, missing view and route isolation');
}

async function run() {
	const { browser, target } = await launchDemo('headless-phase4');
	const errors = [];
	const page = await browser.newPage();
	try {
		page.setDefaultTimeout(8000);
		await page.setViewport({ width: 1440, height: 900 });
		page.on('pageerror', (error) => errors.push(error.message));
		page.on('console', (message) => {
			if (message.type() === 'error' && !message.text().includes('ERR_NAME_NOT_RESOLVED')) errors.push(message.text());
		});
		page.on('response', (response) => {
			if (response.url().startsWith(target.url) && response.status() >= 400) errors.push(response.url());
		});

		await coldLinksAndHashRestore(page, target.url);
		await catalogFiltersAndSort(page);
		await categoriesCrud(page);
		await productsCrudAndValidation(page);
		await detailAndScenarioC(page);
		await deleteProtectionAndIsolation(page, target.url);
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
	console.error('[headless-phase4] FAILED:', error);
	process.exitCode = 1;
});
