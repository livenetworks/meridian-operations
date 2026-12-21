import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launchDemo, waitForDataLayerReady } from './headless-helpers.mjs';
import { waitForModalForm, tableGeometry } from './headless-customer-checks.mjs';

const seed = name => JSON.parse(readFileSync(new URL('../data/' + name + '.json', import.meta.url)));
const first = seed('customers')[0];
const row = id => '#customers-table [data-ashlar-table-row-id="' + id + '"]';
const field = name => '#customer-form [name="' + name + '"]';
const newName = 'Meridian Test Industries';
const renamed = 'Nordic Assembly Group AB';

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
	await page.waitForFunction(path => location.pathname === path, {}, destination);
	await page.waitForSelector('#app-outlet .page-header');
	await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
}

async function contacts(page, container, customer) {
	const links = await page.$$eval(container + ' a[data-ashlar-obfuscator]', anchors =>
		anchors.map(a => a.getAttribute('href').replace(/\s/g, '')));
	assert.ok(links.includes('mailto:' + customer.email), JSON.stringify(links));
	assert.ok(links.includes('tel:' + customer.phone.replace(/\s/g, '')), JSON.stringify(links));
}

async function filter(page, key, value) {
	const selector = '[data-ashlar-filter-key="' + key + '"][data-ashlar-filter-value="' + value + '"]';
	const popover = await page.$eval(selector, el => el.closest('[data-ashlar-popover]').id);
	await page.click('[data-ashlar-popover-for="' + popover + '"]');
	await page.waitForSelector(selector, { visible: true });
	await page.click(selector);
	await page.keyboard.press('Escape');
}

async function directory(page) {
	await page.waitForSelector(row(first.id));
	const full = await tableGeometry(page, true);
	for (const width of [768, 390]) {
		await page.setViewport({ width, height: 844 });
		await tableGeometry(page, true);
	}
	await page.setViewport({ width: 1440, height: 900 });
	await contacts(page, row(first.id), first);
	assert.equal(await page.$eval('#customers-table [data-ashlar-table-total]', el => el.textContent.trim()), '32');
	await page.click('[data-ashlar-sort-field="credit_limit"] [data-ashlar-sort-dir="asc"]');
	await page.waitForFunction(() => location.hash.includes('credit_limit'));
	const sorted = seed('customers').sort((a, b) => a.credit_limit - b.credit_limit);
	await page.waitForFunction(id => document.querySelector('#customers-table tbody tr')?.dataset.ashlarTableRowId === id, {}, sorted[0].id);
	const amounts = await page.$$eval('#customers-table tbody [data-ashlar-label="Credit limit"] [data-ashlar-value]',
		nodes => nodes.map(el => Number(el.dataset.ashlarValue)));
	assert.deepEqual(amounts, sorted.map(c => c.credit_limit));
	await filter(page, 'country', 'Poland');
	await filter(page, 'status', 'Suspended');
	await replace(page, '#customer-search', 'poland');
	await page.waitForFunction(() => {
		const hash = decodeURIComponent(location.hash);
		return hash.includes('poland') && hash.includes('country') && hash.includes('status') &&
			document.querySelector('#customers-table [data-ashlar-table-filtered]')?.textContent.trim() === '1';
	});
	const hash = new URL(page.url()).hash;
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector(row('cus-025'));
	await page.waitForFunction(() => document.querySelector('#customers-table [data-ashlar-table-filtered]')?.textContent.trim() === '1');
	assert.equal(new URL(page.url()).hash, hash);
	assert.equal(await page.$eval('#customer-search', el => el.value), 'poland');
	assert.equal(await page.$$eval('#customers-table tbody [data-ashlar-table-row-id]', rows => rows.length), 1);
	const one = await tableGeometry(page, false);
	assert.ok(Math.abs(one.bar - full.bar) <= 2, 'Toolbar must not stretch to fill a short result');
	assert.ok(Math.abs(one.head - full.head) <= 2, 'Column headers should stay immediately below the toolbar');
	await replace(page, '#customer-search', 'no-such-company');
	await page.waitForSelector('#customers-table [data-ashlar-empty-state="no-results"]', { visible: true });
	await tableGeometry(page, false);
	await page.click('#customers-table [data-ashlar-table-clear]');
	await page.waitForSelector(row(first.id));
	assert.equal(await page.$eval('#customer-search', el => el.value), '');
	await page.waitForFunction(() => !/customers-(search|country|status)/.test(location.hash) &&
		document.querySelectorAll('#customers-table tbody [data-ashlar-table-row-id]').length === 32);
	console.log('  [ok] Sticky header/footer on desktop and mobile, one result, empty state and native Clear');
	console.log('  [ok] Directory, contacts, sort, combined filters, hash reload and empty result recovery');
}

async function save(page) {
	await page.click('#customer-form [type="submit"]');
	await page.waitForFunction(() => !document.getElementById('customer-modal').open && !location.hash.includes('customer-modal'));
	await waitForDataLayerReady(page);
}

async function create(page) {
	await page.click('#app-outlet a[href="#customer-modal"]');
	await page.waitForSelector('#customer-modal[open] > #customer-form');
	await waitForModalForm(page, '', '');
	await replace(page, field('company_name'), newName);
	await replace(page, field('contact_person'), 'Lea West');
	await page.keyboard.press('Tab');
	await page.waitForFunction(name => {
		const key = document.getElementById('customer-form').ashlarAutosave.key;
		return JSON.parse(localStorage.getItem(key))?.company_name === name;
	}, {}, newName);
	await page.reload({ waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#customer-modal[open] > #customer-form');
	await waitForModalForm(page, '', newName);
	assert.equal(await page.$eval(field('contact_person'), el => el.value), 'Lea West');

	await replace(page, field('email'), 'bad-email');
	await replace(page, field('credit_limit'), '-50');
	await page.click('#customer-form [type="submit"]');
	assert.ok(await page.$eval(field('email'), el => el.validity.typeMismatch));
	assert.ok(await page.$eval(field('credit_limit'), el => el.validity.rangeUnderflow));
	assert.equal(await page.$eval('#customer-modal', el => el.open), true);
	assert.equal(await record(page, 'customers', 'cus-033'), null);
	await replace(page, field('email'), 'lea@meridian.example');
	await replace(page, field('country'), 'Estonia');
	await replace(page, field('credit_limit'), '48000.75');
	const draftKey = await page.$eval('#customer-form', el => el.ashlarAutosave.key);
	assert.equal(await page.$eval('#customer-form', el => el.checkValidity()), true);
	await save(page);
	await page.waitForSelector(row('cus-033'));
	const created = await record(page, 'customers', 'cus-033');
	assert.equal(created.company_name, newName);
	assert.equal(created.email, 'lea@meridian.example');
	await page.waitForSelector('#customer-country-filter [data-ashlar-filter-value="Estonia"]');
	assert.equal(created.credit_limit, 48000.75);
	assert.equal(created.orders_count, 0);
	assert.equal(await page.evaluate(key => localStorage.getItem(key), draftKey), null);
	console.log('  [ok] Create, validation, autosave recovery and clearing, assigned ID and numeric defaults');
}

async function detail(page) {
	await route(page, row(first.id) + ' a[href="/customers/cus-001"]', '/customers/cus-001');
	await page.waitForFunction(name => document.getElementById('customer-tabs')?.innerText.includes(name), {}, first.company_name);
	assert.equal(await page.$$eval('#customer-detail [data-ashlar-item]', items => items.length), 1);
	const overview = '[data-ashlar-panel="overview"]';
	await contacts(page, overview, first);
	const text = await page.$eval(overview, el => el.innerText);
	for (const key of ['address', 'contact_person', 'city', 'country', 'tax_id', 'notes', 'status']) {
		assert.ok(text.includes(first[key]), 'Missing ' + key);
	}
	const kpis = await page.$$eval('#customer-kpis [data-ashlar-stat-card] [data-ashlar-stat-value]',
		nodes => nodes.map(el => ({ value: Number(el.dataset.ashlarValue), label: el.innerText })));
	const kpiKeys = ['total_ordered', 'total_paid', 'open_receivables', 'credit_limit'];
	assert.equal(kpis.length, kpiKeys.length);
	kpiKeys.forEach((key, i) => {
		assert.equal(kpis[i].value, first[key], 'Wrong KPI value for ' + key);
		assert.ok(kpis[i].label.trim(), 'Missing formatted ' + key);
	});
	for (const panel of ['orders', 'payments', 'projects', 'activity']) {
		await page.click('a[href="#customer-tabs:' + panel + '"]');
		const selector = '#customer-' + panel + ' [data-ashlar-table-row-id]';
		await page.waitForSelector(selector, { visible: true });
		assert.ok(page.url().includes('customer-tabs:' + panel));
		const ids = await page.$$eval(selector, rows => rows.map(r => r.dataset.ashlarTableRowId));
		const expected = seed(panel === 'activity' ? 'activity_logs' : panel)
			.filter(item => (item.customer_id ?? item.entity_id) === first.id).map(item => item.id);
		assert.deepEqual(ids.sort(), expected.sort(), 'Wrong customer scope in ' + panel);
		if (panel === 'orders') {
			assert.ok(await page.$('#customer-orders a[href="/orders/ord-001"]'));
		}
	}
	await page.reload({ waitUntil: 'domcontentloaded' });
	await page.waitForSelector('[data-ashlar-panel="activity"] [data-ashlar-table-row-id]', { visible: true });
	await page.click('a[href="#customer-tabs:overview"]');
	await page.waitForSelector(overview, { visible: true });
	console.log('  [ok] Overview, KPI amounts, scoped orders, payments, projects, activity and tab reload');
}

async function edit(page) {
	await page.click('#app-outlet a[href="#customer-modal:cus-001"]');
	await waitForModalForm(page, first.id, first.company_name);
	assert.ok(page.url().includes('customer-modal:cus-001'));
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForModalForm(page, first.id, first.company_name);
	await replace(page, field('company_name'), renamed);
	await replace(page, field('email'), 'assembly@meridian.example');
	await page.select(field('status'), 'Suspended');
	await save(page);
	await page.waitForFunction(name => document.getElementById('customer-tabs')?.innerText.includes(name), {}, renamed);
	const updated = await record(page, 'customers', first.id);
	assert.equal(updated.email, 'assembly@meridian.example');
	assert.equal(updated.status, 'Suspended');
	assert.equal(updated.total_ordered, first.total_ordered);
	await contacts(page, '[data-ashlar-panel="overview"]', updated);
	const timeOrigin = await page.evaluate(() => performance.timeOrigin);
	for (const [scope, id] of [['orders', 'ord-001'], ['payments', 'pay-001'], ['projects', 'prj-001']]) {
		// These three UI modules are shells until Phases 5, 6 and 8.
		await route(page, '#main-sidebar a[href="/' + scope + '"]', '/' + scope);
		assert.equal(await page.$('#customer-modal, #customer-dict, #customer-form'), null);
		const linked = await record(page, scope, id);
		assert.equal(linked.customer_name, renamed);
		if (scope === 'orders') assert.equal(linked.customer_status, 'Suspended');
	}
	await route(page, '#main-sidebar a[href="/customers"]', '/customers');
	await page.waitForSelector(row(first.id));
	assert.equal(await page.evaluate(() => performance.timeOrigin), timeOrigin);
	const updatedRow = await page.$eval(row(first.id), el => el.innerText);
	assert.ok(updatedRow.includes(renamed) && updatedRow.includes('Suspended'));
	await contacts(page, row(first.id), updated);
	console.log('  [ok] Deep-linked edit, live details, Scenario A presenters and SPA return to the directory');
}

async function confirmDelete(page, id, blocked) {
	await replace(page, '#customer-search', id);
	await page.waitForFunction(key => {
		const rows = document.querySelectorAll('#customers-table tbody [data-ashlar-table-row-id]');
		return rows.length === 1 && rows[0].dataset.ashlarTableRowId === key;
	}, {}, id);
	const selector = row(id) + ' [data-ashlar-confirm]';
	await page.click(selector);
	await page.waitForSelector(selector + ' [data-ashlar-confirm-active]', { visible: true });
	assert.ok(await record(page, 'customers', id), 'First click must not delete');
	const before = await page.$$eval('[data-ashlar-toast-item]', items => items.filter(el => el.textContent.includes('linked orders')).length);
	await page.click(selector);
	if (blocked) {
		await page.waitForFunction(previous => [...document.querySelectorAll('[data-ashlar-toast-item]')]
			.filter(el => el.textContent.includes('linked orders')).length > previous, {}, before);
		await waitForDataLayerReady(page);
		assert.ok(await record(page, 'customers', id), 'Linked account must still exist');
	} else {
		await page.waitForSelector(row(id), { hidden: true });
		assert.equal(await record(page, 'customers', id), null);
	}
}

async function deletion(page) {
	await route(page, row('cus-032') + ' a[href="/customers/cus-032"]', '/customers/cus-032');
	for (const panel of ['orders', 'payments', 'projects', 'activity']) {
		await page.click('a[href="#customer-tabs:' + panel + '"]');
		await page.waitForSelector('#customer-' + panel + ' [data-ashlar-empty-state]', { visible: true });
		assert.equal(await page.$('#customer-' + panel + ' [data-ashlar-table-row-id]'), null);
	}
	await route(page, '#main-sidebar a[href="/customers"]', '/customers');
	await page.waitForSelector(row('cus-033'));
	// Test orders and projects independently. Attach one existing project to the new account.
	await page.evaluate(() => {
		document.getElementById('projects-coordinator').dispatchEvent(new CustomEvent(
			'ashlar-data-coordinator:request-update',
			{ bubbles: true, detail: { id: 'prj-001', data: { customer_id: 'cus-033' } } }
		));
	});
	await page.waitForFunction(async () =>
		(await document.getElementById('meridian_projects').ashlarDataStore.getById('prj-001')).customer_id === 'cus-033');
	await confirmDelete(page, first.id, true);
	await confirmDelete(page, 'cus-033', true);
	await confirmDelete(page, 'cus-032', false);
	await page.click('#customers-table [data-ashlar-table-clear]');
	await page.waitForSelector(row('cus-033'));
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector(row('cus-033'));
	assert.equal((await record(page, 'customers', first.id)).company_name, renamed);
	assert.equal((await record(page, 'customers', 'cus-033')).company_name, newName);
	assert.equal(await record(page, 'customers', 'cus-032'), null);
	console.log('  [ok] Protected order-only and project-only accounts, confirmed removal and reload persistence');
}

async function updateInPlace(page, base) {
	await page.goto(base + 'customers', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector(row('cus-033'));
	await filter(page, 'country', 'Estonia');
	await page.waitForFunction(() => location.hash.includes('Estonia'));
	await page.evaluate(() => {
		window.Ashlar.dispatch(document.getElementById('customers'), 'ashlar-data-coordinator:request-update', {
			id: 'cus-033', data: { country: 'Sweden', email: 'changed@meridian.example', phone: '+46 123456' }
		});
	});
	await waitForDataLayerReady(page);
	await page.waitForFunction(() => !location.hash.includes('Estonia') &&
		!document.querySelector('#customer-country-filter [value="Estonia"], #customer-country-options [value="Estonia"]') &&
		document.querySelectorAll('#customers-table tbody [data-ashlar-table-row-id]').length === 32);
	await contacts(page, row('cus-033'), await record(page, 'customers', 'cus-033'));
	console.log('  [ok] Updated protected contact links and removed the last use of a selected country');
}

async function failedWrite(page, errors) {
	await page.click(row('cus-002') + ' a[href="#customer-modal:cus-002"]');
	await page.waitForSelector('#customer-modal[open]');
	const before = await record(page, 'customers', 'cus-002');
	await replace(page, field('company_name'), 'Recover this draft');
	const key = await page.$eval('#customer-form', el => el.ashlarAutosave.key);
	// Fail exactly one put in the test origin. Exercise Ashlar's real IndexedDB
	// abort and mutation-error path rather than synthesizing a success or error.
	await page.evaluate(() => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, ...args) {
			if (this.name === 'meridian_customers' && value.id === 'cus-002') {
				IDBObjectStore.prototype.put = put;
				throw new DOMException('Test customer write failure', 'DataError');
			}
			return put.call(this, value, ...args);
		};
	});
	await page.click('#customer-form [type="submit"]');
	await page.waitForFunction(() => document.querySelector('#customer-modal[open] [type="submit"]:enabled') &&
		[...document.querySelectorAll('[data-ashlar-toast-item]')].some(el => el.textContent.includes('Customer operation failed')));
	assert.equal((await record(page, 'customers', 'cus-002')).company_name, before.company_name);
	assert.equal(await page.$eval(field('company_name'), el => el.value), 'Recover this draft');
	await save(page);
	assert.equal((await record(page, 'customers', 'cus-002')).company_name, 'Recover this draft');
	assert.equal(await page.evaluate(key => localStorage.getItem(key), key), null);
	const failure = errors.findIndex(line => line.startsWith('[ashlar-data-store] update failed:') && line.includes('Test customer write failure'));
	assert.notEqual(failure, -1, JSON.stringify(errors));
	errors.splice(failure, 1);
	console.log('  [ok] Aborted customer update kept form values intact and permitted a successful retry');
}

async function deepLinks(page, base) {
	await filter(page, 'country', 'Estonia');
	await page.waitForFunction(() => location.hash.includes('Estonia'));
	await page.reload({ waitUntil: 'domcontentloaded' });
	await page.waitForSelector(row('cus-033'));
	await page.waitForFunction(() => document.querySelector('#customers-table [data-ashlar-table-filtered]')?.textContent.trim() === '1');
	await page.click('#customers-table [data-ashlar-table-clear]');
	await page.waitForSelector(row('cus-001'));
	await page.goto(base + 'customers#customer-modal:cus-033', { waitUntil: 'domcontentloaded' });
	await waitForModalForm(page, 'cus-033', newName);
	await page.goto(base + 'customers#customer-modal:cus-001', { waitUntil: 'domcontentloaded' });
	await waitForModalForm(page, 'cus-001', renamed);
	await page.evaluate(() => { location.hash = 'customer-modal:cus-033'; });
	await waitForModalForm(page, 'cus-033', newName);
	await page.goBack();
	await waitForModalForm(page, 'cus-001', renamed);
	await page.goForward();
	await waitForModalForm(page, 'cus-033', newName);
	await page.evaluate(() => { location.hash = 'customer-modal'; });
	await waitForModalForm(page, '', '');
	assert.equal(await page.$eval(field('_method'), el => el.value), '');
	await page.evaluate(() => { location.hash = 'customer-modal:cus-032'; });
	await page.waitForFunction(() => !location.hash.includes('customer-modal') && !document.getElementById('customer-modal').open &&
		[...document.querySelectorAll('[data-ashlar-toast-item]')].some(el => el.textContent.includes('not found')));
	await page.goto(base + 'customers/cus-032', { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#customer-missing', { visible: true });
	assert.equal(await page.$('#customer-tabs'), null);
	console.log('  [ok] Country hash, deep-linked edit, Back/Forward, edit to New and missing customer');
	await route(page, '#main-sidebar a[href="/products"]', '/products');
	await page.evaluate(() => { location.hash = 'customer-modal:cus-001'; });
	await page.waitForFunction(() => location.hash === '#customer-modal:cus-001');
	assert.equal(await page.$('#customer-modal, #customer-dict, #customer-form'), null);
	console.log('  [ok] A customer hash cannot open the module from Products');
}

async function run() {
	const { browser, target } = await launchDemo('headless-phase3');
	const errors = [];
	const page = await browser.newPage();
	try {
		page.setDefaultTimeout(8000);
		await page.setViewport({ width: 1440, height: 900 });
		page.on('pageerror', error => errors.push(error.message));
		page.on('console', message => {
			if (message.type() === 'error' && !message.text().includes('ERR_NAME_NOT_RESOLVED')) errors.push(message.text());
		});
		page.on('response', response => {
			if (response.url().startsWith(target.url) && response.status() >= 400) errors.push(response.url());
		});
		const cold = seed('customers')[2];
		await page.goto(target.url + 'customers#customer-modal:' + cold.id, { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);
		await waitForModalForm(page, cold.id, cold.company_name);
		await page.keyboard.press('Escape');
		await page.waitForFunction(() => !location.hash && !document.querySelector('#customer-modal[open]'));
		console.log('  [ok] Cold direct edit link opens with the selected customer populated');
		await directory(page);
		await create(page);
		await detail(page);
		await edit(page);
		await deletion(page);
		await deepLinks(page, target.url);
		await updateInPlace(page, target.url);
		await failedWrite(page, errors);
		assert.deepEqual(errors, []);
		console.log('  [ok] No unexpected console errors, unhandled exceptions or failed local HTTP responses');
	} catch (error) {
		console.error(page.url(), errors);
		console.error(await page.evaluate(() => ({
			visible: (document.querySelector('dialog[open]') || document.getElementById('app-outlet'))?.innerText.slice(0, 430),
			invalid: [...document.querySelectorAll('#customer-form :invalid')].map(el => [el.name, el.value, el.validationMessage]),
			count: document.querySelector('#customers-table [data-ashlar-table-filtered]')?.textContent,
			toasts: [...document.querySelectorAll('[data-ashlar-toast-item]')].map(el => el.innerText)
		})));
		throw error;
	} finally {
		await browser.close();
		await target.close();
	}
}

run().catch(error => {
	console.error('[headless-phase3] FAILED:', error);
	process.exitCode = 1;
});
