import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { queryRecords } from '@livenetworks/ashlar/components/data-store/src/data-store-model.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const directory = read('partials/projects/index.html');
const shared = read('partials/projects/shared.html');
const detail = read('partials/projects/detail.html');
const shell = read('index.html');
const projects = JSON.parse(read('data/projects.json'));

test('Phase 8 directory has search, 3 filter sentinels, 6 hash-backed sorts, progress bars, confirm delete, and templates', () => {
	assert.match(directory, /data-ashlar-search-for="projects"/);
	assert.match(directory, /data-ashlar-search-clear-for="projects"/);

	const resetInputs = [...directory.matchAll(/<input\b[^>]*data-ashlar-filter-reset[^>]*>/g)].map((m) => m[0]);
	assert.equal(resetInputs.length, 3);
	const resetKeys = resetInputs.map((input) => input.match(/data-ashlar-filter-key="([^"]+)"/)[1]).sort();
	assert.deepEqual(resetKeys, ['customer_id', 'priority', 'status']);

	const expectedSortFields = ['name', 'status', 'priority', 'due_date', 'budget', 'progress'];
	const sortTags = [...directory.matchAll(/<ul\b[^>]*data-ashlar-sort="projects"[^>]*>/g)].map((m) => m[0]);
	const sortFields = sortTags.map((tag) => {
		assert.match(tag, /data-ashlar-hash="projects-sort"/);
		return tag.match(/data-ashlar-sort-field="([^"]+)"/)[1];
	});
	for (const field of expectedSortFields) {
		assert.ok(sortFields.includes(field), 'Missing project sort control for ' + field);
		assert.ok(projects.every((p) => Object.hasOwn(p, field)), 'Missing field on project record: ' + field);
	}

	const prjStore = shell.match(/<li\b[^>]*\bid="meridian_projects"[^>]*>/)[0];
	const prjFields = prjStore.match(/data-ashlar-data-store-search-fields="([^"]+)"/)[1].split(',');
	assert.deepEqual(queryRecords(projects, { search: 'Palletizing' }, prjFields).records.map((p) => p.id), ['prj-001']);
	assert.deepEqual(
		queryRecords(projects, { filters: { status: ['Active'], priority: ['Critical'] } }, prjFields).records.map((p) => p.id).sort(),
		['prj-001', 'prj-005']
	);
	assert.deepEqual(
		queryRecords(projects, { filters: { customer_id: ['cus-002'] } }, prjFields).records.map((p) => p.id),
		['prj-002']
	);

	assert.match(directory, /data-ashlar-progress="\{\{progress\}\}"/);
	assert.match(directory, /data-ashlar-confirm\b/);
	assert.match(directory, /data-ashlar-confirm-idle/);
	assert.match(directory, /data-ashlar-confirm-active/);
	assert.match(directory, /data-ashlar-table-row-action="delete"/);
	assert.match(directory, /data-ashlar-template="projects-empty"/);
	assert.match(directory, /data-ashlar-template="projects-empty-filtered"/);
	assert.match(directory, /data-ashlar-template="project-customer-option"/);
});

test('Phase 8 shared modals have authored-only fields (no manual progress), options selects, error items, and complete dict', () => {
	const partials = readdirSync(new URL('../partials/projects/', import.meta.url))
		.filter((file) => file.endsWith('.html'))
		.map((file) => read('partials/projects/' + file));
	const html = [shell, ...partials].join('\n');

	assert.equal([...html.matchAll(/<dialog\b[^>]*\bid="project-modal"/g)].length, 1);
	assert.equal([...html.matchAll(/<form\b[^>]*\bid="project-form"/g)].length, 1);
	assert.equal([...html.matchAll(/<dialog\b[^>]*\bid="task-modal"/g)].length, 1);
	assert.equal([...html.matchAll(/<form\b[^>]*\bid="task-form"/g)].length, 1);
	assert.match(shared, /<dialog\b[^>]*class="ashlar-modal"[^>]*\bid="project-modal"[^>]*>\s*<form\b/);
	assert.match(shared, /<dialog\b[^>]*class="ashlar-modal"[^>]*\bid="task-modal"[^>]*>\s*<form\b/);

	const prjForm = shared.match(/<form\b[^>]*\bid="project-form"[^>]*>([\s\S]*?)<\/form>/);
	assert.doesNotMatch(prjForm[0].match(/<form\b[^>]*>/)[0], /data-ashlar-validate\b/);
	assert.match(prjForm[0], /data-ashlar-autosave="meridian-project-form"/);
	assert.match(prjForm[0], /data-ashlar-data-coordinator-scope="projects"/);
	const prjNames = new Set([...prjForm[1].matchAll(/\bname="([^"]+)"/g)].map((m) => m[1]));
	for (const authored of ['name', 'customer_id', 'manager_id', 'status', 'priority', 'budget', 'start_date', 'due_date', 'description']) {
		assert.ok(prjNames.has(authored), 'Missing authored project field ' + authored);
	}
	for (const derived of ['progress', 'tasks_count', 'completed_tasks_count', 'overdue_tasks_count']) {
		assert.equal(prjNames.has(derived), false, 'Derived field must not be in #project-form: ' + derived);
	}

	const tskForm = shared.match(/<form\b[^>]*\bid="task-form"[^>]*>([\s\S]*?)<\/form>/);
	assert.doesNotMatch(tskForm[0].match(/<form\b[^>]*>/)[0], /data-ashlar-validate\b/);
	assert.match(tskForm[0], /data-ashlar-autosave="meridian-task-form"/);
	assert.match(tskForm[0], /data-ashlar-data-coordinator-scope="tasks"/);
	const tskNames = new Set([...tskForm[1].matchAll(/\bname="([^"]+)"/g)].map((m) => m[1]));
	for (const authored of ['title', 'project_id', 'assignee_id', 'status', 'priority', 'start_date', 'due_date', 'description']) {
		assert.ok(tskNames.has(authored), 'Missing authored task field ' + authored);
	}
	for (const derived of ['is_overdue', 'completed_at']) {
		assert.equal(tskNames.has(derived), false, 'Derived field must not be in #task-form: ' + derived);
	}

	assert.match(shared, /data-ashlar-options="customers"/);
	assert.match(shared, /data-ashlar-options="projects"/);
	assert.match(shared, /data-ashlar-options="employees"/);
	for (const errKey of ['customer_missing', 'manager_missing', 'budget_negative', 'project_missing', 'assignee_missing', 'due_before_start']) {
		assert.ok(shared.includes(`data-ashlar-validate-error="${errKey}"`), 'Missing validation error key ' + errKey);
	}

	assert.match(shared, /id="project-dict"/);
	for (const prefix of [
		'project-created', 'project-updated', 'project-status-updated', 'project-deleted', 'project-blocked',
		'project-dates', 'project-customer-missing', 'project-manager-missing', 'project-budget', 'project-missing', 'project-error',
		'task-created', 'task-updated', 'task-status-updated', 'task-deleted', 'task-dates',
		'task-project-missing', 'task-assignee-missing', 'task-missing', 'task-error'
	]) {
		assert.ok(shared.includes(`data-meridian-dict="${prefix}-title"`), 'Missing dict title ' + prefix);
		assert.ok(shared.includes(`data-meridian-dict="${prefix}-message"`), 'Missing dict message ' + prefix);
	}
});

test('Phase 8 detail KPIs, circular-progress, quick statuses, 4 tabs, safe task filters, and route-scoped overlays', () => {
	const kpiSection = detail.match(/<section\b[^>]*\bid="project-kpis"[^>]*>([\s\S]*?)<\/section>/)[1];
	assert.equal([...kpiSection.matchAll(/<article\b[^>]*data-ashlar-stat-card\b/g)].length, 5);
	assert.match(kpiSection, /data-ashlar-circular-progress="\{\{progress\}\}"/);
	assert.match(kpiSection, /data-meridian-project-progress-ring/);

	assert.match(detail, /data-meridian-project-status="\{\{id\}\}"/);
	assert.match(detail, /data-meridian-task-status="\{\{id\}\}"/);
	assert.match(detail, /data-meridian-project-delete="\{\{id\}\}"/);

	for (const panel of ['tasks', 'team', 'overview', 'activity']) {
		assert.ok(detail.includes(`href="#project-tabs:${panel}"`));
		assert.ok(detail.includes(`data-ashlar-panel="${panel}"`));
	}
	assert.match(detail, /data-ashlar-list="project-detail"/);
	assert.match(detail, /data-ashlar-table="project-tasks"/);
	assert.match(detail, /data-ashlar-table="project-team"/);
	assert.match(detail, /data-ashlar-table="project-activity"/);
	assert.doesNotMatch(detail, /data-ashlar-filter-key="project_id"/, 'No filter control may target project_id on #tasks');
	assert.match(detail, /data-ashlar-template="project-detail-empty"/);
	assert.match(detail, /data-ashlar-template="project-detail-empty-filtered"/);

	const routes = [...shell.matchAll(/<template\b[^>]*data-ashlar-include="partials\/projects\/shared\.html"[^>]*>/g)];
	assert.deepEqual(routes.map(([tag]) => tag.match(/data-ashlar-route="([^"]+)"/)[1]).sort(), ['/projects', '/projects/:id']);
	for (const [tag] of routes) assert.match(tag, /data-ashlar-route-target="project-overlays"/);
	assert.doesNotMatch(shell.match(/<div\b[^>]*\bid="project-overlays"[^>]*>/)[0], /data-ashlar-route-keep/);
});

test('Phase 8 coordinator follows §9.5 contract with unified CQS submit bridge and no anti-Ashlar hacks', () => {
	const source = read('coordinators/projects-coordinator.js');
	const lineCount = source.trimEnd().split(/\r?\n/).length;
	assert.ok(lineCount <= 240, 'Expected lean projects-coordinator.js <= 240 lines, got ' + lineCount);
	assert.match(source, /§9\.5/);
	assert.match(source, /\bregisterComponent\s*\(/);
	assert.match(source, /\bdefineAttrs\s*\(/);
	assert.match(source, /\battrSpec\s*\(/);
	assert.match(source, /\.prototype\.destroy\s*=\s*function\b/);

	const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
	assert.doesNotMatch(code, /\bdocument\.|\.createElement\s*\(|\.innerHTML\s*=|\.insertAdjacentHTML\s*\(/);
	assert.doesNotMatch(code, /\.ashlarDataStore\.(?:create|update|delete|clearAll)\s*\(/);

	for (const evt of [
		'ashlar-data-coordinator:request-create',
		'ashlar-data-coordinator:request-update',
		'ashlar-data-coordinator:request-delete',
		'ashlar-table:set-data',
		'ashlar-validate:set-custom',
		'ashlar-validate:clear-custom',
		'ashlar-toast:enqueue',
		'meridian-projects:delete-rejected',
		'meridian-projects:date-rejected',
		'meridian-tasks:date-rejected'
	]) {
		assert.ok(source.includes(evt), 'Missing expected event ' + evt);
	}
});
