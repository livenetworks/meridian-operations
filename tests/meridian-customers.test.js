import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { queryRecords } from '@livenetworks/ashlar/components/data-store/src/data-store-model.js';
import { createDefaults } from '../models/persistence-model.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const directory = read('partials/customers/index.html');
const detail = read('partials/customers/detail.html');
const shared = read('partials/customers/shared.html');
const shell = read('index.html');
const customers = JSON.parse(read('data/customers.json'));

test('Phase 3 directory uses searchable customer fields and sortable stored values', () => {
	const store = shell.match(/<li\b[^>]*\bid="meridian_customers"[^>]*>/)[0];
	const fields = store.match(/data-ashlar-data-store-search-fields="([^"]+)"/)[1].split(',');
	const sorts = [...directory.matchAll(/data-ashlar-sort-field="([^"]+)"/g)].map(m => m[1]);
	for (const field of ['company_name', 'status', 'credit_limit', 'orders_count', 'total_ordered', 'open_receivables']) {
		assert.ok(sorts.includes(field), 'Missing sort control for ' + field);
		assert.ok(customers.every(c => Object.hasOwn(c, field)));
	}
	const matches = queryRecords(customers, {
		search: 'poland',
		filters: { status: ['Suspended'], country: ['Poland'] }
	}, fields);
	assert.deepEqual(matches.records.map(c => c.id), ['cus-025']);
	for (const value of [customers[0].email, customers[0].contact_person, customers[0].tax_id]) {
		assert.deepEqual(queryRecords(customers, { search: value }, fields).records.map(c => c.id), ['cus-001']);
	}
	assert.match(directory, /data-ashlar-template="customers-empty-filtered"/);
	assert.match(directory, /data-ashlar-confirm-idle/);
	assert.match(directory, /data-ashlar-confirm-active/);
});

test('Phase 3 shares one customer form and keeps calculated totals out of its payload', () => {
	const partials = ['customers', 'shell'].flatMap(dir =>
		readdirSync(new URL('../partials/' + dir + '/', import.meta.url))
			.filter(file => file.endsWith('.html')).map(file => read('partials/' + dir + '/' + file)));
	const html = [shell, ...partials].join('\n');
	assert.equal([...html.matchAll(/<dialog\b[^>]*\bid="customer-modal"/g)].length, 1);
	assert.equal([...html.matchAll(/<form\b[^>]*\bid="customer-form"/g)].length, 1);
	const forms = [...shared.matchAll(/<dialog\b[^>]*\bid="customer-modal"[^>]*>\s*(<form\b[^>]*\bid="customer-form"[^>]*>[\s\S]*?<\/form>)/g)];
	assert.equal(forms.length, 1);
	const form = forms[0][1];
	assert.match(form, /data-ashlar-data-coordinator-scope="customers"/);
	assert.match(form, /data-ashlar-validate/);
	assert.match(form, /data-ashlar-autosave="meridian-customer-form"/);
	const names = new Set([...form.matchAll(/\bname="([^"]+)"/g)].map(m => m[1]));
	const derived = ['total_ordered', 'total_paid', 'open_receivables', 'orders_count', 'active_orders_count'];
	for (const name of derived) {
		assert.equal(names.has(name), false);
		assert.equal(createDefaults('customers', 'cus-033')[name], 0);
	}
	for (const field of Object.keys(customers[0]).filter(k => k !== 'id' && !derived.includes(k))) {
		assert.ok(names.has(field), 'Missing customer field ' + field);
	}
});

test('Phase 3 keeps contact protection, semantic controls, and addressable panels in customer views', () => {
	assert.match(shared, /<a\b[^>]*data-ashlar-obfuscator\b/);
	assert.match(shared, /<textarea\b[^>]*data-ashlar-autoresize\b/);
	assert.equal([...shared.matchAll(/<h3\b/g)].length, 1);
	for (const view of [directory, detail]) {
		assert.match(view, /data-meridian-contact="email"/);
		assert.match(view, /data-meridian-contact="phone"/);
	}
	assert.match(directory, /data-ashlar-table-row-action="delete"/);
	assert.match(directory, /<menu>/);
	assert.doesNotMatch(directory, /action-group/);
	assert.match(directory, /#customer-modal:{{id}}/);
	assert.match(detail, /data-ashlar-list="customer-detail"/);
	assert.match(detail, /#customer-modal:{{id}}/);
	for (const panel of ['overview', 'orders', 'payments', 'projects', 'activity']) {
		assert.ok(detail.includes('href="#customer-tabs:' + panel + '"'));
		assert.ok(detail.includes('data-ashlar-panel="' + panel + '"'));
	}
});

test('Phase 3 owns its form, templates and messages only on the two customer routes', () => {
	const notifications = read('partials/shell/notifications.html');
	assert.match(notifications, /data-ashlar-toast-item/);
	assert.doesNotMatch(notifications, /<dialog|data-meridian-dict|customer-/);
	assert.doesNotMatch(shared, /data-customer-dict|customer-form-loading/);
	assert.match(shared, /data-meridian-dict="customer-blocked-message"/);
	const routes = [...shell.matchAll(/<template\b[^>]*data-ashlar-include="partials\/customers\/shared\.html"[^>]*>/g)];
	assert.deepEqual(routes.map(([tag]) => tag.match(/data-ashlar-route="([^"]+)"/)[1]).sort(), ['/customers', '/customers/:id']);
	for (const [tag] of routes) assert.match(tag, /data-ashlar-route-target="customer-overlays"/);
	assert.doesNotMatch(shell.match(/<div\b[^>]*id="customer-overlays"[^>]*>/)[0], /data-ashlar-route-keep/);
});

test('Phase 3 coordinator uses scoped event commands, HTML templates, and no anti-Ashlar hacks', () => {
	const source = read('coordinators/customers-coordinator.js');
	assert.match(source, /§9\.5/);
	assert.match(source, /\bregisterComponent\s*\(/);
	const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
	assert.doesNotMatch(code, /\bdocument\.|\.createElement\s*\(|\.innerHTML\s*=|\.insertAdjacentHTML\s*\(/);
	assert.doesNotMatch(code, /\.ashlarDataStore\.(?:create|update|delete|clearAll)\s*\(/);
	assert.doesNotMatch(code, /\b(?:_onRoute|_refreshDetail|_beforeOpen|_prepare)\b|form\.remove\s*\(/);
	assert.match(code, /ashlar-data-coordinator:request-delete/);
});
