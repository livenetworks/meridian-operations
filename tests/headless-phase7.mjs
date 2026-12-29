import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launchDemo, waitForDataLayerReady } from './headless-helpers.mjs';

const seed = (name) => JSON.parse(readFileSync(new URL('../data/' + name + '.json', import.meta.url)));
const empSeed = seed('employees');
const prjSeed = seed('projects');
const tskSeed = seed('tasks');
const actSeed = seed('activity_logs');

const emp001 = empSeed.find((e) => e.id === 'emp-001');
const emp002 = empSeed.find((e) => e.id === 'emp-002');
const emp004 = empSeed.find((e) => e.id === 'emp-004');
const emp012 = empSeed.find((e) => e.id === 'emp-012');

const eRow = (id) => '#employees-table [data-ashlar-table-row-id="' + id + '"]';

async function record(page, entity, id) {
	return page.evaluate((scope, key) =>
		document.getElementById('meridian_' + scope).ashlarDataStore.getById(key), entity, id);
}

async function waitForSettled(page) {
	await page.evaluate(async () => {
		const layer = document.getElementById('meridian-data-layer');
		const delivery = document.getElementById('meridian-delivery-domain');
		for (let round = 0; round < 3; round++) {
			await Promise.all([
				layer?.meridianLocalPersistence?.settled,
				delivery?.meridianDeliveryRollups?.settled,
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

async function contacts(page, container, emp) {
	const links = await page.$$eval(container + ' a[data-ashlar-obfuscator]', (anchors) =>
		anchors.map((a) => a.getAttribute('href').replace(/\s/g, '')));
	assert.ok(links.includes('mailto:' + emp.email), 'Missing decoded mailto in ' + container + ': ' + JSON.stringify(links));
	assert.ok(links.includes('tel:' + emp.phone.replace(/\s/g, '')), 'Missing decoded tel in ' + container + ': ' + JSON.stringify(links));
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
	for (const btn of closeButtons) await btn.click().catch(() => {});
	await page.waitForFunction(() => document.querySelectorAll('[data-ashlar-toast-item]').length === 0);
}

async function waitForEmployeeModal(page, expectedId, expectedName) {
	await page.waitForSelector('#employee-modal[open] > #employee-form', { visible: true });
	await page.waitForFunction((id, name) => {
		const form = document.getElementById('employee-form');
		const sel = document.getElementById('employee-manager-id');
		return form && sel && sel.options.length > 1 &&
			form.elements.id.value === id &&
			form.elements.full_name.value === name;
	}, {}, expectedId, expectedName);
}

async function waitForRoute(page, expectedPath) {
	await page.waitForFunction((p) => location.pathname === p, {}, expectedPath);
	await page.waitForSelector('#app-outlet .page-header');
	await page.waitForFunction(() => document.getAnimations({ subtree: true }).every((a) => a.playState !== 'running'));
}

async function coldDeepLinkAndReset(page, base) {
	await page.goto(base + 'employees#employee-modal:emp-002', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await waitForEmployeeModal(page, emp002.id, emp002.full_name);
	assert.equal(await page.$eval('#employee-manager-id', (el) => el.value), 'emp-001');

	// Switch to top-level employee -> manager_id must reset cleanly to ''
	await page.evaluate(() => { location.hash = 'employee-modal:emp-001'; });
	await waitForEmployeeModal(page, emp001.id, emp001.full_name);
	assert.equal(await page.$eval('#employee-manager-id', (el) => el.value), '');

	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !location.hash && !document.getElementById('employee-modal')?.open);
	console.log('  [ok] Cold deep-link edit and nullable manager reset verified');
}

async function directoryChecks(page) {
	await page.waitForSelector(eRow(emp001.id));
	assert.equal(await page.$eval('#employees-table [data-ashlar-table-total]', (el) => el.textContent.trim()), '12');
	await contacts(page, eRow(emp001.id), emp001);

	// Workload bar comparison: emp-012 (Idle, 0%) vs emp-004 (Overloaded, 100%)
	const idleBar = await page.$eval(eRow('emp-012') + ' [data-ashlar-progress]', (el) => ({
		now: el.getAttribute('aria-valuenow'),
		width: el.style.width,
		text: el.closest('tr').innerText
	}));
	assert.equal(idleBar.now, '0');
	assert.equal(idleBar.width, '0%');
	assert.ok(idleBar.text.includes('Idle'));

	const overBar = await page.$eval(eRow('emp-004') + ' [data-ashlar-progress]', (el) => ({
		now: el.getAttribute('aria-valuenow'),
		width: el.style.width,
		text: el.closest('tr').innerText
	}));
	assert.equal(overBar.now, '8');
	assert.equal(overBar.width, '100%');
	assert.ok(overBar.text.includes('Overloaded'));
	assert.ok(overBar.text.includes('15 active'));

	// Search by name, position, department
	await replace(page, '#employee-search', 'Richter');
	await page.waitForFunction(() =>
		document.querySelectorAll('#employees-table tbody [data-ashlar-table-row-id]').length === 1 &&
		document.querySelector('#employees-table tbody tr')?.dataset.ashlarTableRowId === 'emp-004');
	await replace(page, '#employee-search', 'Commissioning');
	await page.waitForFunction(() =>
		document.querySelectorAll('#employees-table tbody [data-ashlar-table-row-id]').length === 1 &&
		document.querySelector('#employees-table tbody tr')?.dataset.ashlarTableRowId === 'emp-007');
	await replace(page, '#employee-search', 'Logistics');
	await page.waitForFunction(() =>
		document.querySelector('#employees-table [data-ashlar-table-filtered]')?.textContent.trim() === '2');

	await page.click('#employees-directory [data-ashlar-search-clear-for="employees"]');
	await page.waitForFunction(() =>
		document.querySelectorAll('#employees-table tbody [data-ashlar-table-row-id]').length === 12);

	// Combined hash-backed filters surviving reload
	await filter(page, 'department', 'Engineering');
	await filter(page, 'status', 'On Leave');
	await page.waitForFunction(() =>
		window.Ashlar.hashFilterDecode(window.Ashlar.hashGet('employees-department'))?.values.includes('Engineering') &&
		window.Ashlar.hashFilterDecode(window.Ashlar.hashGet('employees-status'))?.values.includes('On Leave') &&
		document.querySelector('#employees-table [data-ashlar-table-filtered]')?.textContent.trim() === '1' &&
		document.querySelector('#employees-table tbody tr')?.dataset.ashlarTableRowId === 'emp-011');
	const savedHash = new URL(page.url()).hash;
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector(eRow('emp-011'));
	assert.equal(new URL(page.url()).hash, savedHash);
	assert.equal(await page.$eval('#employees-table [data-ashlar-table-filtered]', (el) => el.textContent.trim()), '1');

	// Empty filtered state + Clear filters
	await replace(page, '#employee-search', 'no-such-employee');
	await page.waitForSelector('#employees-table [data-ashlar-empty-state="no-results"]', { visible: true });
	await page.click('#employees-directory [data-ashlar-table-clear]');
	await page.waitForFunction(() =>
		document.querySelectorAll('#employees-table tbody [data-ashlar-table-row-id]').length === 12);

	// Sort by full_name, hire_date, active_tasks_count
	const byName = [...empSeed].sort((a, b) => a.full_name.localeCompare(b.full_name));
	await page.click('[data-ashlar-sort-field="full_name"] [data-ashlar-sort-dir="asc"]');
	await page.waitForFunction((id) =>
		document.querySelector('#employees-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byName[0].id);

	const byHireAsc = [...empSeed].sort((a, b) => a.hire_date.localeCompare(b.hire_date));
	await page.click('[data-ashlar-sort-field="hire_date"] [data-ashlar-sort-dir="asc"]');
	await page.waitForFunction((id) =>
		document.querySelector('#employees-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byHireAsc[0].id);

	const byTasksDesc = [...empSeed].sort((a, b) => b.active_tasks_count - a.active_tasks_count);
	await page.click('[data-ashlar-sort-field="active_tasks_count"] [data-ashlar-sort-dir="asc"]');
	await page.waitForSelector('[data-ashlar-sort-field="active_tasks_count"][data-ashlar-sort-state="asc"]');
	await page.click('[data-ashlar-sort-field="active_tasks_count"] [data-ashlar-sort-dir="desc"]');
	await page.waitForFunction((id) =>
		document.querySelector('#employees-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byTasksDesc[0].id);

	await page.click('[data-ashlar-sort-field="active_tasks_count"] [data-ashlar-sort-dir="none"]');
	await page.waitForFunction(() => !location.hash.includes('employees-sort'));
	console.log('  [ok] Directory contacts, workload bars, search, hash filters, reload, empty state and sorts verified');
}

async function createAndAutosaveChecks(page) {
	await page.click('#app-outlet a[href="#employee-modal"]');
	await waitForEmployeeModal(page, '', '');

	await replace(page, '#employee-full-name', 'Mia Kralj');
	await replace(page, '#employee-position', 'QA Compliance Lead');
	await replace(page, '#employee-department', 'Quality Assurance');
	await replace(page, '#employee-email', 'not-an-email');
	await page.click('#employee-form button[type="submit"]');
	await page.waitForSelector('#employee-email ~ [data-ashlar-validate-errors] [data-ashlar-validate-error="typeMismatch"]:not(.hidden)');
	assert.equal(await page.$eval('#employee-modal', (el) => el.open), true);

	// Draft must still survive reload after blocked invalid submit
	const draftKey = await page.$eval('#employee-form', (el) => el.ashlarAutosave.key);
	await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k) || '{}')?.full_name === 'Mia Kralj', {}, draftKey);
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await waitForEmployeeModal(page, '', 'Mia Kralj');
	assert.equal(await page.$eval('#employee-department', (el) => el.value), 'Quality Assurance');

	const prevCreated = await countToasts(page, 'Employee added');
	await replace(page, '#employee-email', 'mia.kralj@meridian.example');
	await replace(page, '#employee-phone', '+43 1 590 2399');
	await page.select('#employee-manager-id', 'emp-003');
	await page.click('#employee-form button[type="submit"]');
	await waitForNewToast(page, 'Employee added', prevCreated);
	await waitForSettled(page);
	await dismissToasts(page);

	const created = await record(page, 'employees', 'emp-013');
	assert.ok(created);
	assert.equal(created.full_name, 'Mia Kralj');
	assert.equal(created.manager_name, 'Ana Novak');
	assert.equal(created.workload_level, 'Idle');
	assert.equal(created.active_tasks_count, 0);
	assert.equal(await page.evaluate((k) => localStorage.getItem(k), draftKey), null);
	await page.waitForSelector('#employee-department-filter [data-ashlar-filter-value="Quality Assurance"]');
	console.log('  [ok] Create, invalid-submit autosave draft survival, ID allocation and dynamic department filter verified');
}

async function hierarchyGuardsAndRename(page, base) {
	// UI guards on emp-001 (self, 2-step cycle via emp-002, 3-step cycle via emp-004)
	await page.click(eRow('emp-001') + ' a[href="#employee-modal:emp-001"]');
	await waitForEmployeeModal(page, 'emp-001', emp001.full_name);

	const prevSelf = await countToasts(page, 'Invalid reporting line');
	await page.select('#employee-manager-id', 'emp-001');
	await page.click('#employee-form button[type="submit"]');
	await page.waitForSelector('[data-ashlar-validate-error="manager_self"]:not(.hidden)');
	await waitForNewToast(page, 'Invalid reporting line', prevSelf);
	await dismissToasts(page);

	const prevCycle = await countToasts(page, 'Management cycle blocked');
	await page.select('#employee-manager-id', 'emp-002');
	await page.click('#employee-form button[type="submit"]');
	await page.waitForSelector('[data-ashlar-validate-error="manager_cycle"]:not(.hidden)');
	await waitForNewToast(page, 'Management cycle blocked', prevCycle);
	await dismissToasts(page);

	const prevCycle3 = await countToasts(page, 'Management cycle blocked');
	await page.select('#employee-manager-id', 'emp-004');
	await page.click('#employee-form button[type="submit"]');
	await page.waitForSelector('[data-ashlar-validate-error="manager_cycle"]:not(.hidden)');
	await waitForNewToast(page, 'Management cycle blocked', prevCycle3);
	await dismissToasts(page);

	// Direct CQS command rejection must emit meridian-employees:hierarchy-rejected without stranding _inflight
	const rejectedEvent = await page.evaluate(() => new Promise((resolve) => {
		const coord = document.getElementById('employees');
		const layer = document.getElementById('meridian-data-layer');
		layer.addEventListener('meridian-employees:hierarchy-rejected', (e) => resolve(e.detail), { once: true });
		window.Ashlar.dispatch(coord, 'ashlar-data-coordinator:request-update', {
			id: 'emp-001', data: { manager_id: 'emp-002' }
		});
	}));
	assert.equal(rejectedEvent.reason, 'manager_cycle');
	await waitForDataLayerReady(page);
	assert.equal((await record(page, 'employees', 'emp-001')).manager_id, null);

	// Rename emp-001 while modal is open -> emp-002 manager_name updates live
	const prevUpdated = await countToasts(page, 'Employee updated');
	await page.select('#employee-manager-id', '');
	await replace(page, '#employee-full-name', 'Elena Kostova-Weber');
	await page.click('#employee-form button[type="submit"]');
	await waitForNewToast(page, 'Employee updated', prevUpdated);
	await waitForSettled(page);
	await dismissToasts(page);

	await page.waitForFunction(() =>
		document.querySelector('#employees-table [data-ashlar-table-row-id="emp-002"]')?.innerText.includes('Elena Kostova-Weber'));
	await page.click(eRow('emp-002') + ' a[href="/employees/emp-002"]');
	await waitForRoute(page, '/employees/emp-002');
	await page.waitForFunction(() => document.getElementById('employee-detail')?.innerText.includes('Elena Kostova-Weber'));
	console.log('  [ok] UI + command-layer hierarchy guards (self, 2-step, 3-step) and live manager rename verified');

	// Return to emp-001 detail via manager link inside detail profile
	await page.click('#employee-detail a[href="/employees/emp-001"]');
	await waitForRoute(page, '/employees/emp-001');
	await page.waitForFunction(() => document.getElementById('employee-detail')?.innerText.includes('Top-level'));
	await contacts(page, '#employee-detail', { ...emp001, full_name: 'Elena Kostova-Weber' });

	// Reports tab + reload persistence
	await page.click('a[href="#employee-tabs:reports"]');
	await page.waitForSelector('#employee-reports tbody [data-ashlar-table-row-id]', { visible: true });
	const expectedReports = empSeed.filter((e) => e.manager_id === 'emp-001').map((e) => e.id).sort();
	const actualReports = await page.$$eval('#employee-reports tbody [data-ashlar-table-row-id]', (els) => els.map((e) => e.dataset.ashlarTableRowId).sort());
	assert.deepEqual(actualReports, expectedReports);
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('[data-ashlar-panel="reports"] tbody [data-ashlar-table-row-id]', { visible: true });

	// Activity tab
	await page.click('a[href="#employee-tabs:activity"]');
	await page.waitForSelector('#employee-activity tbody [data-ashlar-table-row-id]', { visible: true });
	assert.ok((await page.$$eval('#employee-activity tbody [data-ashlar-table-row-id]', (els) => els.length)) >= actSeed.filter((a) => a.entity_type === 'employees' && a.entity_id === 'emp-001').length);

	// High-workload emp-004 detail: 5 KPIs, 22 tasks with 3 visible Overdue badges, 8 projects, empty reports
	await page.goto(base + 'employees/emp-004', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('#employee-kpis');
	assert.equal(await page.$$eval('#employee-kpis [data-ashlar-stat-card]', (els) => els.length), 5);
	await page.waitForSelector('#employee-tasks tbody [data-ashlar-table-row-id]');
	const emp4Tasks = tskSeed.filter((t) => t.assignee_id === 'emp-004');
	assert.equal(await page.$$eval('#employee-tasks tbody [data-ashlar-table-row-id]', (els) => els.length), emp4Tasks.length);
	const overdueBadges = await page.$$eval('#employee-tasks tbody [data-ashlar-show="is_overdue"]:not(.hidden)', (els) => els.length);
	assert.equal(overdueBadges, emp004.overdue_tasks_count);
	assert.ok(await page.$('#employee-tasks a[href^="/projects/prj-"]'));

	await page.click('a[href="#employee-tabs:projects"]');
	await page.waitForSelector('#employee-projects tbody [data-ashlar-table-row-id]', { visible: true });
	const expectedPrjIds = new Set([
		...prjSeed.filter((p) => p.manager_id === 'emp-004').map((p) => p.id),
		...emp4Tasks.map((t) => t.project_id)
	]);
	assert.equal(await page.$$eval('#employee-projects tbody [data-ashlar-table-row-id]', (els) => els.length), expectedPrjIds.size);

	await page.click('a[href="#employee-tabs:reports"]');
	await page.waitForSelector('#employee-reports [data-ashlar-empty-state]', { visible: true });

	// Idle emp-012 detail: empty states across all 4 tabs
	await page.goto(base + 'employees/emp-012', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('#employee-kpis');
	for (const panel of ['tasks', 'projects', 'reports', 'activity']) {
		await page.click('a[href="#employee-tabs:' + panel + '"]');
		await page.waitForSelector('#employee-' + panel + ' [data-ashlar-empty-state]', { visible: true });
		assert.equal(await page.$('#employee-' + panel + ' [data-ashlar-table-row-id]'), null);
	}
	console.log('  [ok] Detail views for emp-001, emp-004 (22 tasks/3 overdue/8 projects) and emp-012 (all empty) verified');
}

async function deleteAndIsolationChecks(page, base) {
	await page.goto(base + 'employees', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector(eRow('emp-012'));

	// Blocked deletes: emp-002 (manages projects), emp-004 (assigned tasks), emp-001 (direct reports)
	for (const id of ['emp-002', 'emp-004', 'emp-001']) {
		const prev = await countToasts(page, 'Employee deletion restricted');
		const btn = eRow(id) + ' [data-ashlar-table-row-action="delete"]';
		await page.click(btn);
		await page.click(btn);
		await waitForNewToast(page, 'Employee deletion restricted', prev);
		await waitForSettled(page);
		assert.ok(await record(page, 'employees', id), id + ' must remain protected');
		await dismissToasts(page);
	}

	// Unlinked emp-012 deletes cleanly and persists across reload
	const prevDel = await countToasts(page, 'Employee deleted');
	const delBtn = eRow('emp-012') + ' [data-ashlar-table-row-action="delete"]';
	await page.click(delBtn);
	await page.click(delBtn);
	await waitForNewToast(page, 'Employee deleted', prevDel);
	await waitForSettled(page);
	await dismissToasts(page);

	assert.equal(await record(page, 'employees', 'emp-012'), null);
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	assert.equal(await record(page, 'employees', 'emp-012'), null);

	await page.goto(base + 'employees/emp-012', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('#employee-missing', { visible: true });

	// Route isolation check: #employee-modal absent on /projects
	await page.click('#main-sidebar a[href="/projects"]');
	await waitForRoute(page, '/projects');
	assert.equal(await page.$('#employee-modal, #employee-form, #employee-dict'), null);
	console.log('  [ok] Delete protections (projects/tasks/direct reports), confirmed delete, missing view and route isolation verified');
}

const { browser, target } = await launchDemo('phase-7-employees');
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });

const errors = [];
page.on('console', (msg) => {
	if (msg.type() === 'error' && !msg.text().includes('ERR_NAME_NOT_RESOLVED')) errors.push('console.error: ' + msg.text());
});
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
page.on('response', (res) => {
	if (res.url().startsWith(target.url) && res.status() >= 400) errors.push('http ' + res.status() + ': ' + res.url());
});

try {
	await coldDeepLinkAndReset(page, target.url);
	await directoryChecks(page);
	await createAndAutosaveChecks(page);
	await hierarchyGuardsAndRename(page, target.url);
	await deleteAndIsolationChecks(page, target.url);
	assert.deepEqual(errors, [], 'Unexpected browser errors:\n' + errors.join('\n'));
	console.log('[phase-7-employees] PASS — directory, deep-link, autosave, hierarchy guards, rename, detail tabs, delete protection, and isolation verified');
} finally {
	await browser.close();
	await target.close();
}
