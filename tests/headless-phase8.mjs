import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launchDemo, waitForDataLayerReady } from './headless-helpers.mjs';

const seed = (name) => JSON.parse(readFileSync(new URL('../data/' + name + '.json', import.meta.url)));
const prjSeed = seed('projects');
const tskSeed = seed('tasks');

const prj001 = prjSeed.find((p) => p.id === 'prj-001');
const tsk001 = tskSeed.find((t) => t.id === 'tsk-001');
const tsk007 = tskSeed.find((t) => t.id === 'tsk-007');
const tsk048 = tskSeed.find((t) => t.id === 'tsk-048');

const pRow = (id) => '#projects-table [data-ashlar-table-row-id="' + id + '"]';
const tRow = (id) => '#project-tasks [data-ashlar-table-row-id="' + id + '"]';
const teamRow = (id) => '#project-team [data-ashlar-table-row-id="' + id + '"]';

async function record(page, entity, id) {
	return page.evaluate((scope, key) =>
		document.getElementById('meridian_' + scope).ashlarDataStore.getById(key), entity, id);
}

async function waitForSettled(page) {
	await page.evaluate(async () => {
		const layer = document.getElementById('meridian-data-layer');
		const delivery = document.getElementById('meridian-delivery-domain');
		for (let round = 0; round < 4; round++) {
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

async function setDateValue(page, selector, value) {
	await page.$eval(selector, (el, val) => {
		el.value = val;
		el.dispatchEvent(new Event('input', { bubbles: true }));
		el.dispatchEvent(new Event('change', { bubbles: true }));
	}, value);
}

async function filter(page, key, value) {
	const selector = '[data-ashlar-filter-key="' + key + '"][data-ashlar-filter-value="' + value + '"]';
	await page.waitForSelector(selector);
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

async function waitForProjectModal(page, expectedId, expectedName) {
	await page.waitForSelector('#project-modal[open] > #project-form', { visible: true });
	await page.waitForFunction((id, name) => {
		const form = document.getElementById('project-form');
		const cus = document.getElementById('project-customer-id');
		const mgr = document.getElementById('project-manager-id');
		return form && cus && mgr && cus.options.length > 1 && mgr.options.length > 1 &&
			form.elements.id.value === id && form.elements.name.value === name;
	}, {}, expectedId, expectedName);
}

async function waitForTaskModal(page, expectedId, expectedTitle) {
	await page.waitForSelector('#task-modal[open] > #task-form', { visible: true });
	await page.waitForFunction((id, title) => {
		const form = document.getElementById('task-form');
		const prj = document.getElementById('task-project-id');
		const emp = document.getElementById('task-assignee-id');
		return form && prj && emp && prj.options.length > 1 && emp.options.length > 1 &&
			form.elements.id.value === id && form.elements.title.value === title;
	}, {}, expectedId, expectedTitle);
}

async function waitForRoute(page, expectedPath) {
	await page.waitForFunction((p) => location.pathname === p, {}, expectedPath);
	await page.waitForSelector('#app-outlet .page-header');
	await page.waitForFunction(() => document.getAnimations({ subtree: true }).every((a) => a.playState !== 'running'));
}

async function coldDeepLinks(page, base) {
	await page.goto(base + 'projects#project-modal:prj-001', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await waitForProjectModal(page, prj001.id, prj001.name);
	assert.equal(await page.$eval('#project-customer-id', (el) => el.value), prj001.customer_id);
	assert.equal(await page.$eval('#project-manager-id', (el) => el.value), prj001.manager_id);
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !location.hash && !document.getElementById('project-modal')?.open);

	await page.goto(base + 'projects/prj-001#task-modal:tsk-007', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await waitForTaskModal(page, tsk007.id, tsk007.title);
	assert.equal(await page.$eval('#task-assignee-id', (el) => el.value), tsk007.assignee_id);

	// Nullable assignee reset check using tsk-048 (unassigned)
	await page.evaluate(() => { location.hash = 'task-modal:tsk-048'; });
	await waitForTaskModal(page, tsk048.id, tsk048.title);
	assert.equal(await page.$eval('#task-assignee-id', (el) => el.value), '');
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !location.hash && !document.getElementById('task-modal')?.open);
	console.log('  [ok] Cold deep-links for project and task modals + nullable assignee reset verified');
}

async function directoryChecks(page, base) {
	await page.goto(base + 'projects', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector(pRow('prj-001'));
	assert.equal(await page.$eval('#projects-table [data-ashlar-table-total]', (el) => el.textContent.trim()), '8');

	// Progress 75% on prj-001
	const bar1 = await page.$eval(pRow('prj-001') + ' [data-ashlar-progress]', (el) => ({
		now: el.getAttribute('aria-valuenow'),
		width: el.style.width
	}));
	assert.equal(bar1.now, '75');
	assert.equal(bar1.width, '75%');

	// Overdue badge visible on Active prj-002 (due 2025-12-15), hidden on Completed prj-003 & Cancelled prj-008
	assert.ok(await page.$(pRow('prj-002') + ' [data-ashlar-show="is_overdue"]:not(.hidden)'));
	assert.equal(await page.$(pRow('prj-003') + ' [data-ashlar-show="is_overdue"]:not(.hidden)'), null);
	assert.equal(await page.$(pRow('prj-008') + ' [data-ashlar-show="is_overdue"]:not(.hidden)'), null);

	// Search
	await replace(page, '#project-search', 'Palletizing');
	await page.waitForFunction(() =>
		document.querySelectorAll('#projects-table tbody [data-ashlar-table-row-id]').length === 1 &&
		document.querySelector('#projects-table tbody tr')?.dataset.ashlarTableRowId === 'prj-001');
	await page.click('#projects-directory [data-ashlar-search-clear-for="projects"]');
	await page.waitForFunction(() => document.querySelectorAll('#projects-table tbody [data-ashlar-table-row-id]').length === 8);

	// Hash filters surviving reload + #task-form [name=project_id] still lists all 8 projects
	await filter(page, 'status', 'Active');
	await filter(page, 'priority', 'Critical');
	await page.waitForFunction(() => document.querySelector('#projects-table [data-ashlar-table-filtered]')?.textContent.trim() === '2');
	const savedHash = new URL(page.url()).hash;
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector(pRow('prj-001'));
	assert.equal(new URL(page.url()).hash, savedHash);
	assert.equal(await page.$eval('#projects-table [data-ashlar-table-filtered]', (el) => el.textContent.trim()), '2');

	const projectOptionCount = await page.$$eval('#task-form [name="project_id"] option:not([value=""])', (opts) => opts.length);
	assert.equal(projectOptionCount, 8, 'Options select must bypass directory filters and list all 8 projects');

	// Empty filtered state + Clear filters
	await replace(page, '#project-search', 'nonexistent-project-xyz');
	await page.waitForSelector('#projects-table [data-ashlar-empty-state="no-results"]', { visible: true });
	await page.click('#projects-directory [data-ashlar-table-clear]');
	await page.waitForFunction(() => document.querySelectorAll('#projects-table tbody [data-ashlar-table-row-id]').length === 8);

	// Sorts: due_date, budget, progress
	const byDueAsc = [...prjSeed].sort((a, b) => a.due_date.localeCompare(b.due_date));
	await page.click('[data-ashlar-sort-field="due_date"] [data-ashlar-sort-dir="asc"]');
	await page.waitForFunction((id) => document.querySelector('#projects-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byDueAsc[0].id);

	const byBudgetDesc = [...prjSeed].sort((a, b) => b.budget - a.budget);
	await page.click('[data-ashlar-sort-field="budget"] [data-ashlar-sort-dir="asc"]');
	await page.waitForSelector('[data-ashlar-sort-field="budget"][data-ashlar-sort-state="asc"]');
	await page.click('[data-ashlar-sort-field="budget"] [data-ashlar-sort-dir="desc"]');
	await page.waitForFunction((id) => document.querySelector('#projects-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byBudgetDesc[0].id);

	const byProgressDesc = [...prjSeed].sort((a, b) => b.progress - a.progress);
	await page.click('[data-ashlar-sort-field="progress"] [data-ashlar-sort-dir="asc"]');
	await page.waitForSelector('[data-ashlar-sort-field="progress"][data-ashlar-sort-state="asc"]');
	await page.click('[data-ashlar-sort-field="progress"] [data-ashlar-sort-dir="desc"]');
	await page.waitForFunction((id) => document.querySelector('#projects-table tbody tr')?.dataset.ashlarTableRowId === id, {}, byProgressDesc[0].id);

	await page.click('[data-ashlar-sort-field="progress"] [data-ashlar-sort-dir="none"]');
	await page.waitForFunction(() => !location.hash.includes('projects-sort'));
	console.log('  [ok] Directory 8 rows, 75% bar, overdue badges, search, hash filters, unfiltered options, and sorts verified');
}

async function dateGuardsAndCreateProject(page) {
	// Partial CQS date guard on prj-001 (start_date 2026-09-01)
	const rejectedEvent = await page.evaluate(() => new Promise((resolve) => {
		const coord = document.getElementById('projects');
		const layer = document.getElementById('meridian-data-layer');
		layer.addEventListener('meridian-projects:date-rejected', (e) => resolve(e.detail), { once: true });
		window.Ashlar.dispatch(coord, 'ashlar-data-coordinator:request-update', {
			id: 'prj-001', data: { due_date: '2026-01-01' }
		});
	}));
	assert.equal(rejectedEvent.reason, 'due_before_start');
	await dismissToasts(page);
	assert.equal((await record(page, 'projects', 'prj-001')).due_date, prj001.due_date);

	// UI date validation + autosave draft survival across reload
	await page.click('#app-outlet a[href="#project-modal"]');
	await waitForProjectModal(page, '', '');
	await replace(page, '#project-name', 'Adriatic Conveyor Cell Pilot');
	await page.select('#project-customer-id', 'cus-001');
	await page.select('#project-manager-id', 'emp-002');
	await replace(page, '#project-budget', '75000');
	await setDateValue(page, '#project-start-date', '2026-12-10');
	await setDateValue(page, '#project-due-date', '2026-12-01');
	const prevWarn = await countToasts(page, 'Invalid project dates');
	await page.click('#project-form button[type="submit"]');
	await page.waitForSelector('#project-due-date ~ [data-ashlar-validate-errors] [data-ashlar-validate-error="due_before_start"]:not(.hidden)');
	await waitForNewToast(page, 'Invalid project dates', prevWarn);
	assert.equal(await page.$eval('#project-modal', (el) => el.open), true);

	const draftKey = await page.$eval('#project-form', (el) => el.ashlarAutosave.key);
	await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k) || '{}')?.name === 'Adriatic Conveyor Cell Pilot', {}, draftKey);
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await waitForProjectModal(page, '', 'Adriatic Conveyor Cell Pilot');
	await dismissToasts(page);

	// Verify truly cold restore (empty options + synthetic change) retains stamp until options arrive,
	// then clears it so subsequent user changes survive options rebuilds.
	const coldOk = await page.evaluate(() => {
		const form = document.getElementById('project-form'), sel = document.getElementById('project-customer-id');
		const savedOpts = [...sel.options].filter((o) => o.value !== '').map((o) => ({ id: o.value, company_name: o.textContent }));
		for (let i = sel.options.length - 1; i >= 0; i--) if (sel.options[i].value !== '') sel.remove(i);
		sel.removeAttribute('data-ashlar-value'); sel.value = '';
		const data = { customer_id: 'cus-001' };
		form.dispatchEvent(new CustomEvent('ashlar-autosave:before-restore', { bubbles: true, cancelable: true, detail: { target: form, data } }));
		window.Ashlar.populateForm(form, data);
		sel.dispatchEvent(new Event('change', { bubbles: true }));
		window.Ashlar.dispatch(form, 'ashlar-autosave:restored', { target: form, data });
		const stampKeptWhileCold = sel.getAttribute('data-ashlar-value') === 'cus-001';
		window.Ashlar.dispatch(sel, 'ashlar-options:set-data', { data: savedOpts });
		return { stampKeptWhileCold, valueAfterHydrate: sel.value, stampAfterHydrate: sel.getAttribute('data-ashlar-value') };
	});
	assert.deepEqual(coldOk, { stampKeptWhileCold: true, valueAfterHydrate: 'cus-001', stampAfterHydrate: null });
	await page.select('#project-customer-id', 'cus-002');
	await page.evaluate(() => window.Ashlar.dispatch(document.getElementById('project-customer-id'), 'ashlar-options:request-data', { options: 'customers' }));
	await page.waitForFunction(() => document.getElementById('project-customer-id')?.options.length > 1 && document.getElementById('project-customer-id').value === 'cus-002');
	assert.equal(await page.$eval('#project-customer-id', (el) => el.value), 'cus-002');
	await page.select('#project-customer-id', 'cus-001');

	const prevCreated = await countToasts(page, 'Project created');
	await setDateValue(page, '#project-due-date', '2027-06-01');
	await page.click('#project-form button[type="submit"]');
	await waitForNewToast(page, 'Project created', prevCreated);
	await waitForSettled(page);
	await dismissToasts(page);

	const created = await record(page, 'projects', 'prj-009');
	assert.ok(created);
	assert.equal(created.progress, 0);
	assert.equal(created.tasks_count, 0);
	assert.equal(created.budget, 75000);
	assert.equal(await page.evaluate((k) => localStorage.getItem(k), draftKey), null);
	console.log('  [ok] Partial CQS date guard, UI validation, autosave survival, and prj-009 create (0%) verified');
}

async function detailAndScenariosEF(page, base) {
	await page.goto(base + 'projects/prj-001', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('[data-meridian-project-progress-ring][aria-valuenow="75"]');
	await page.waitForSelector(tRow('tsk-007'));
	assert.equal(await page.$$eval('#project-kpis [data-ashlar-stat-card]', (els) => els.length), 5);
	const todayIso = await page.evaluate(() => new Date().toISOString().slice(0, 10));

	// Assignee filter keeps every row strictly inside prj-001
	await filter(page, 'assignee_id', 'emp-004');
	await page.waitForFunction(() => {
		const rows = [...document.querySelectorAll('#project-tasks tbody [data-ashlar-table-row-id]')];
		return rows.length === 3 && rows.every((r) => r._ashlarRecord?.project_id === 'prj-001');
	});
	await page.click('#project-tasks > .ashlar-table__toolbar [data-ashlar-table-clear]');
	await page.waitForFunction(() => document.querySelectorAll('#project-tasks tbody [data-ashlar-table-row-id]').length === 8);

	// Check team roster initially (emp-002 PM, emp-004 2 active / 3 total)
	await page.click('a[href="#project-tabs:team"]');
	await page.waitForSelector(teamRow('emp-002'));
	await page.waitForSelector(teamRow('emp-004'));
	assert.ok((await page.$eval(teamRow('emp-004'), (el) => el.innerText)).includes('2 active'));
	assert.ok((await page.$eval(teamRow('emp-004'), (el) => el.innerText)).includes('15 active'));

	// Switch back to tasks & verify modal date validation + completed_at lifecycle + consecutive saves
	await page.click('a[href="#project-tabs:tasks"]');
	await page.waitForSelector(tRow('tsk-007'));

	// Modal edit tsk-007: reject bad due_date, then complete -> stamp todayIso -> 88%
	await page.click(tRow('tsk-007') + ' a[href="#task-modal:tsk-007"]');
	await waitForTaskModal(page, 'tsk-007', tsk007.title);
	await setDateValue(page, '#task-due-date', '2026-01-01');
	const prevTskDate = await countToasts(page, 'Invalid task dates');
	await page.click('#task-form button[type="submit"]');
	await page.waitForSelector('#task-due-date ~ [data-ashlar-validate-errors] [data-ashlar-validate-error="due_before_start"]:not(.hidden)');
	await waitForNewToast(page, 'Invalid task dates', prevTskDate);
	await dismissToasts(page);

	const prevUp1 = await countToasts(page, 'Task updated');
	await setDateValue(page, '#task-due-date', tsk007.due_date);
	await page.select('#task-status', 'Completed');
	await page.click('#task-form button[type="submit"]');
	await waitForNewToast(page, 'Task updated', prevUp1);
	await waitForSettled(page);
	await dismissToasts(page);

	assert.equal((await record(page, 'tasks', 'tsk-007')).completed_at, todayIso);
	await page.waitForSelector('[data-meridian-project-progress-ring][aria-valuenow="88"]');
	assert.equal((await record(page, 'employees', 'emp-004')).active_tasks_count, 14);

	// Consecutive modal edit #2 on tsk-007: Completed -> Todo clears completed_at -> 75%
	await page.click(tRow('tsk-007') + ' a[href="#task-modal:tsk-007"]');
	await waitForTaskModal(page, 'tsk-007', tsk007.title);
	const prevUp2 = await countToasts(page, 'Task updated');
	await page.select('#task-status', 'Todo');
	await page.click('#task-form button[type="submit"]');
	await waitForNewToast(page, 'Task updated', prevUp2);
	await waitForSettled(page);
	await dismissToasts(page);

	assert.equal((await record(page, 'tasks', 'tsk-007')).completed_at, null);
	await page.waitForSelector('[data-meridian-project-progress-ring][aria-valuenow="75"]');
	assert.equal((await record(page, 'employees', 'emp-004')).active_tasks_count, 15);

	// Consecutive modal edit #3 on tsk-001 (Completed, 2026-09-15): keep completed_at intact
	await page.click(tRow('tsk-001') + ' a[href="#task-modal:tsk-001"]');
	await waitForTaskModal(page, 'tsk-001', tsk001.title);
	const prevUp3 = await countToasts(page, 'Task updated');
	await replace(page, '#task-title', tsk001.title + ' — Verified');
	await page.click('#task-form button[type="submit"]');
	await waitForNewToast(page, 'Task updated', prevUp3);
	await waitForSettled(page);
	await dismissToasts(page);
	assert.equal((await record(page, 'tasks', 'tsk-001')).completed_at, '2026-09-15');

	// Quick status select tsk-007 -> Completed (75% -> 88%, emp-004: 15 -> 14)
	const prevQuick = await countToasts(page, 'Task status updated');
	await page.select(tRow('tsk-007') + ' [data-meridian-task-status="tsk-007"]', 'Completed');
	await waitForNewToast(page, 'Task status updated', prevQuick);
	await waitForSettled(page);
	await dismissToasts(page);
	await page.waitForSelector('[data-meridian-project-progress-ring][aria-valuenow="88"]');

	// Create new task on prj-001 (pre-filled project_id) assigned to idle emp-012 -> 7/9 = 78%
	await page.click('#project-detail header.page-header a[href="#task-modal"]');
	await waitForTaskModal(page, '', '');
	assert.equal(await page.$eval('#task-project-id', (el) => el.value), 'prj-001');
	const prevTskNew = await countToasts(page, 'Task created');
	await replace(page, '#task-title', 'Final PLC documentation sign-off');
	await page.select('#task-assignee-id', 'emp-012');
	await setDateValue(page, '#task-start-date', '2026-12-20');
	await setDateValue(page, '#task-due-date', '2027-02-10');
	await page.click('#task-form button[type="submit"]');
	await waitForNewToast(page, 'Task created', prevTskNew);
	await waitForSettled(page);
	await dismissToasts(page);
	await page.waitForSelector('[data-meridian-project-progress-ring][aria-valuenow="78"]');

	// Verify emp-012 now appears in #project-team & #project-activity logged task updates
	await page.click('a[href="#project-tabs:team"]');
	await page.waitForSelector(teamRow('emp-012'));
	assert.ok((await page.$eval(teamRow('emp-012'), (el) => el.innerText)).includes('Balanced'));
	await page.click('a[href="#project-tabs:activity"]');
	await page.waitForSelector('#project-activity tbody [data-ashlar-table-row-id]');
	const actText = await page.$eval('#project-activity', (el) => el.innerText);
	assert.ok(actText.includes('Final PLC documentation sign-off'), 'Expected newly created task audit row in #project-activity');

	// Scenario F: navigate SPA to /employees and verify emp-004 (14 active) and emp-012 (1 active Balanced) without reload
	await page.click('#main-sidebar a[href="/employees"]');
	await waitForRoute(page, '/employees');
	await page.waitForSelector('#employees-table [data-ashlar-table-row-id="emp-012"]');
	const emp4Text = await page.$eval('#employees-table [data-ashlar-table-row-id="emp-004"]', (el) => el.innerText);
	const emp12Text = await page.$eval('#employees-table [data-ashlar-table-row-id="emp-012"]', (el) => el.innerText);
	assert.ok(emp4Text.includes('14 active'), 'emp-004 should reflect 14 active tasks, got: ' + emp4Text);
	assert.ok(emp12Text.includes('1 active') && emp12Text.includes('Balanced'), 'emp-012 should reflect 1 active Balanced, got: ' + emp12Text);
	console.log('  [ok] Detail KPIs, team roster, assignee scope, date guards, completed_at lifecycle, activity, and Scenarios E+F verified');
}

async function deleteAndIsolationChecks(page, base) {
	// Route isolation check right on /employees
	assert.equal(await page.$('#project-modal, #task-modal, #project-dict'), null);

	// Blocked delete on prj-001 (has tasks)
	await page.click('#main-sidebar a[href="/projects"]');
	await waitForRoute(page, '/projects');
	await page.waitForSelector(pRow('prj-001'));
	const prevBlocked = await countToasts(page, 'Project deletion restricted');
	const btn1 = pRow('prj-001') + ' [data-ashlar-table-row-action="delete"]';
	await page.click(btn1);
	await page.click(btn1);
	await waitForNewToast(page, 'Project deletion restricted', prevBlocked);
	await dismissToasts(page);
	assert.ok(await record(page, 'projects', 'prj-001'));

	// Confirmed delete on prj-009 (0 tasks) from detail page navigates back to /projects
	await page.click(pRow('prj-009') + ' a[href="/projects/prj-009"]');
	await waitForRoute(page, '/projects/prj-009');
	await page.waitForSelector('[data-meridian-project-delete="prj-009"]');
	const prevDel = await countToasts(page, 'Project deleted');
	const delBtn = '[data-meridian-project-delete="prj-009"]';
	await page.click(delBtn);
	await page.click(delBtn);
	await waitForNewToast(page, 'Project deleted', prevDel);
	await waitForRoute(page, '/projects');
	await waitForSettled(page);
	await dismissToasts(page);

	assert.equal(await record(page, 'projects', 'prj-009'), null);
	await page.reload({ waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	assert.equal(await record(page, 'projects', 'prj-009'), null);

	await page.goto(base + 'projects/prj-009', { waitUntil: 'domcontentloaded' });
	await waitForDataLayerReady(page);
	await page.waitForSelector('#project-missing', { visible: true });
	console.log('  [ok] Delete protection, detail delete redirect, reload persistence, missing state, and route isolation verified');
}

const { browser, target } = await launchDemo('phase-8-projects');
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
	await coldDeepLinks(page, target.url);
	await directoryChecks(page, target.url);
	await dateGuardsAndCreateProject(page);
	await detailAndScenariosEF(page, target.url);
	await deleteAndIsolationChecks(page, target.url);
	assert.deepEqual(errors, [], 'Unexpected browser errors:\n' + errors.join('\n'));
	console.log('[phase-8-projects] PASS — directory, deep-links, date guards, completed_at, Scenarios E+F, delete protection, and isolation verified');
} finally {
	await browser.close();
	await target.close();
}
