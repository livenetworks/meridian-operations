import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { queryRecords } from '@livenetworks/ashlar/components/data-store/src/data-store-model.js';
import { WORKLOAD_PROGRESS_MAX } from '../models/delivery-model.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const directory = read('partials/employees/index.html');
const shared = read('partials/employees/shared.html');
const detail = read('partials/employees/detail.html');
const shell = read('index.html');
const employees = JSON.parse(read('data/employees.json'));

test('Phase 7 directory has search, 2 filter sentinels, 6 sorts, workload max sync, confirm delete, and templates', () => {
	assert.match(directory, /data-ashlar-search-for="employees"/);
	assert.match(directory, /data-ashlar-search-clear-for="employees"/);

	const resetInputs = [...directory.matchAll(/<input\b[^>]*data-ashlar-filter-reset[^>]*>/g)].map((m) => m[0]);
	assert.equal(resetInputs.length, 2);
	const resetKeys = resetInputs.map((input) => {
		const m = input.match(/data-ashlar-filter-key="([^"]+)"/);
		assert.ok(m, 'Missing data-ashlar-filter-key on reset sentinel: ' + input);
		return m[1];
	}).sort();
	assert.deepEqual(resetKeys, ['department', 'status']);

	const expectedSortFields = ['full_name', 'department', 'hire_date', 'status', 'projects_count', 'active_tasks_count'];
	const sortTags = [...directory.matchAll(/<ul\b[^>]*data-ashlar-sort="employees"[^>]*>/g)].map((m) => m[0]);
	const sortFields = sortTags.map((tag) => {
		assert.match(tag, /data-ashlar-hash="employees-sort"/);
		return tag.match(/data-ashlar-sort-field="([^"]+)"/)[1];
	});
	for (const field of expectedSortFields) {
		assert.ok(sortFields.includes(field), 'Missing employee sort control for ' + field);
		assert.ok(employees.every((e) => Object.hasOwn(e, field)), 'Missing field on employee record: ' + field);
	}

	const empStore = shell.match(/<li\b[^>]*\bid="meridian_employees"[^>]*>/)[0];
	const empFields = empStore.match(/data-ashlar-data-store-search-fields="([^"]+)"/)[1].split(',');
	assert.deepEqual(queryRecords(employees, { search: 'Richter' }, empFields).records.map((e) => e.id), ['emp-004']);
	assert.deepEqual(queryRecords(employees, { search: 'Commissioning' }, empFields).records.map((e) => e.id), ['emp-007']);
	assert.equal(queryRecords(employees, { search: 'Logistics' }, empFields).filtered, 2);
	assert.deepEqual(
		queryRecords(employees, { filters: { department: ['Engineering'], status: ['On Leave'] } }, empFields).records.map((e) => e.id),
		['emp-011']
	);

	assert.ok(directory.includes('data-ashlar-progress-max="' + WORKLOAD_PROGRESS_MAX + '"'));
	assert.ok(detail.includes('data-ashlar-progress-max="' + WORKLOAD_PROGRESS_MAX + '"'));
	assert.match(directory, /data-ashlar-confirm\b/);
	assert.match(directory, /data-ashlar-confirm-idle/);
	assert.match(directory, /data-ashlar-confirm-active/);
	assert.match(directory, /data-ashlar-table-row-action="delete"/);
	assert.match(directory, /data-ashlar-template="employees-empty"/);
	assert.match(directory, /data-ashlar-template="employees-empty-filtered"/);
	assert.match(directory, /data-ashlar-template="employee-department-option"/);
});

test('Phase 7 shared modal has one #employee-form, 8 authored fields, 0 derived fields, base64 contact template, errors, and dict', () => {
	const partials = readdirSync(new URL('../partials/employees/', import.meta.url))
		.filter((file) => file.endsWith('.html'))
		.map((file) => read('partials/employees/' + file));
	const html = [shell, ...partials].join('\n');

	assert.equal([...html.matchAll(/<dialog\b[^>]*\bid="employee-modal"/g)].length, 1);
	assert.equal([...html.matchAll(/<form\b[^>]*\bid="employee-form"/g)].length, 1);
	assert.match(shared, /<dialog\b[^>]*class="ashlar-modal"[^>]*\bid="employee-modal"[^>]*>\s*<form\b/);

	const openTag = shared.match(/<form\b[^>]*\bid="employee-form"[^>]*>/)[0];
	assert.doesNotMatch(openTag, /data-ashlar-validate\b/, 'data-ashlar-validate must live on controls, not <form>');
	assert.match(openTag, /data-ashlar-form="employee-form"/);
	assert.match(openTag, /data-ashlar-data-coordinator-scope="employees"/);
	assert.match(openTag, /data-ashlar-autosave="meridian-employee-form"/);
	assert.match(openTag, /data-ashlar-form-action-edit="\/employees\/:id"/);

	const names = new Set([...shared.matchAll(/\bname="([^"]+)"/g)].map((m) => m[1]));
	for (const authored of ['full_name', 'position', 'department', 'status', 'email', 'phone', 'hire_date', 'manager_id']) {
		assert.ok(names.has(authored), 'Missing authored employee field ' + authored);
	}
	for (const derived of ['projects_count', 'active_tasks_count', 'completed_tasks_count', 'overdue_tasks_count', 'workload_level']) {
		assert.equal(names.has(derived), false, 'Derived field must not be in #employee-form: ' + derived);
	}

	assert.match(shared, /<select\b[^>]*name="manager_id"[^>]*data-ashlar-options="employees"[^>]*data-ashlar-options-value="id"[^>]*data-ashlar-options-label="manager_option_label"/);
	assert.match(shared, /<option\s+value="">None \/ Top-level<\/option>/);
	assert.match(shared, /<template\b[^>]*data-ashlar-template="employee-contact"[^>]*>\s*<a\b[^>]*data-ashlar-obfuscator\b[^>]*data-ashlar-obfuscator-codec="base64"/);

	for (const errKey of ['manager_self', 'manager_cycle', 'manager_missing']) {
		assert.ok(shared.includes('data-ashlar-validate-error="' + errKey + '"'), 'Missing validation error key ' + errKey);
	}

	assert.match(shared, /id="employee-dict"/);
	for (const prefix of ['created', 'updated', 'deleted', 'blocked', 'self', 'cycle', 'manager-missing', 'missing', 'error']) {
		assert.ok(shared.includes('data-meridian-dict="employee-' + prefix + '-title"'), 'Missing dict title ' + prefix);
		assert.ok(shared.includes('data-meridian-dict="employee-' + prefix + '-message"'), 'Missing dict message ' + prefix);
	}
});

test('Phase 7 detail KPIs, profile, 4 tabs, contacts, missing templates, and route-scoped overlays', () => {
	const kpiSection = detail.match(/<section\b[^>]*\bid="employee-kpis"[^>]*>([\s\S]*?)<\/section>/)[1];
	assert.equal([...kpiSection.matchAll(/<article\b[^>]*data-ashlar-stat-card\b/g)].length, 5);

	for (const view of [directory, detail]) {
		assert.match(view, /data-meridian-contact="email"/);
		assert.match(view, /data-meridian-contact="phone"/);
	}
	assert.match(detail, /<time\b[^>]*data-ashlar-date="medium"[^>]*datetime="\{\{hire_date\}\}"/);

	for (const panel of ['tasks', 'projects', 'reports', 'activity']) {
		assert.ok(detail.includes('href="#employee-tabs:' + panel + '"'));
		assert.ok(detail.includes('data-ashlar-panel="' + panel + '"'));
	}

	assert.match(detail, /data-ashlar-list="employee-detail"/);
	assert.match(detail, /data-ashlar-table="employee-tasks"/);
	assert.match(detail, /data-ashlar-table="employee-projects"/);
	assert.match(detail, /data-ashlar-table="employee-reports"/);
	assert.match(detail, /data-ashlar-table="employee-activity"/);
	assert.ok(detail.includes('data-meridian-employee-delete="{{id}}"'));
	assert.match(detail, /data-ashlar-template="employee-detail-empty"/);
	assert.match(detail, /data-ashlar-template="employee-detail-empty-filtered"/);

	const routes = [...shell.matchAll(/<template\b[^>]*data-ashlar-include="partials\/employees\/shared\.html"[^>]*>/g)];
	assert.deepEqual(
		routes.map(([tag]) => tag.match(/data-ashlar-route="([^"]+)"/)[1]).sort(),
		['/employees', '/employees/:id']
	);
	for (const [tag] of routes) assert.match(tag, /data-ashlar-route-target="employee-overlays"/);
	assert.doesNotMatch(shell.match(/<div\b[^>]*\bid="employee-overlays"[^>]*>/)[0], /data-ashlar-route-keep/);
});

test('Phase 7 coordinator follows §9.5 contract with CQS events and no anti-Ashlar hacks', () => {
	const source = read('coordinators/employees-coordinator.js');
	const lineCount = source.trimEnd().split(/\r?\n/).length;
	assert.ok(lineCount <= 240, 'Expected lean employees-coordinator.js <= 240 lines, got ' + lineCount);
	assert.match(source, /§9\.5/);
	assert.match(source, /\bregisterComponent\s*\(/);
	assert.match(source, /\bdefineAttrs\s*\(/);
	assert.match(source, /\battrSpec\s*\(/);
	assert.match(source, /\.prototype\.destroy\s*=\s*function\b/);

	const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
	assert.doesNotMatch(code, /\bdocument\.|\.createElement\s*\(|\.innerHTML\s*=|\.insertAdjacentHTML\s*\(/);
	assert.doesNotMatch(code, /\.ashlarDataStore\.(?:create|update|delete|clearAll)\s*\(/);

	for (const evt of [
		'ashlar-data-coordinator:request-delete',
		'ashlar-validate:set-custom',
		'ashlar-validate:clear-custom',
		'ashlar-toast:enqueue',
		'meridian-employees:delete-rejected',
		'meridian-employees:hierarchy-rejected'
	]) {
		assert.ok(source.includes(evt), 'Missing expected event ' + evt);
	}
});
