import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { queryRecords } from '@livenetworks/ashlar/components/data-store/src/data-store-model.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const directory = read('partials/orders/index.html');
const formPartial = read('partials/orders/form.html');
const detail = read('partials/orders/detail.html');
const shared = read('partials/orders/shared.html');
const shell = read('index.html');
const orders = JSON.parse(read('data/orders.json'));

test('Phase 5 directory has search, 3 filter sentinels, all sorts, queryRecords sanity, confirm delete, and templates', () => {
	assert.match(directory, /data-ashlar-search-for="orders"/);
	assert.match(directory, /data-ashlar-search-clear-for="orders"/);

	// Exactly 3 filter reset sentinels (status, payment_status, customer_id), each with filter-key and filter-reset.
	const resetInputs = [...directory.matchAll(/<input\b[^>]*data-ashlar-filter-reset[^>]*>/g)].map((m) => m[0]);
	assert.equal(resetInputs.length, 3);
	const resetKeys = resetInputs.map((input) => {
		const m = input.match(/data-ashlar-filter-key="([^"]+)"/);
		assert.ok(m, 'Missing data-ashlar-filter-key on reset sentinel: ' + input);
		return m[1];
	}).sort();
	assert.deepEqual(resetKeys, ['customer_id', 'payment_status', 'status']);

	// Sort controls on all stored fields with hash="orders-sort" and every record owns those fields.
	const expectedSortFields = [
		'order_number',
		'created_at',
		'expected_delivery_at',
		'items_count',
		'status',
		'total',
		'paid_amount',
		'outstanding_amount',
		'payment_status'
	];
	const sortTags = [...directory.matchAll(/<ul\b[^>]*data-ashlar-sort="orders"[^>]*>/g)].map((m) => m[0]);
	const sortFields = sortTags.map((tag) => {
		assert.match(tag, /data-ashlar-hash="orders-sort"/);
		return tag.match(/data-ashlar-sort-field="([^"]+)"/)[1];
	});
	for (const field of expectedSortFields) {
		assert.ok(sortFields.includes(field), 'Missing order sort control for ' + field);
		assert.ok(orders.every((o) => Object.hasOwn(o, field)), 'Missing field on order record: ' + field);
	}

	// queryRecords sanity checks against data/orders.json.
	const ordStore = shell.match(/<li\b[^>]*\bid="meridian_orders"[^>]*>/)[0];
	const ordFields = ordStore.match(/data-ashlar-data-store-search-fields="([^"]+)"/)[1].split(',');
	assert.equal(
		queryRecords(orders, { filters: { status: ['Draft'] } }, ordFields).filtered,
		orders.filter((o) => o.status === 'Draft').length
	);
	assert.equal(
		queryRecords(orders, { filters: { payment_status: ['Unpaid'] } }, ordFields).filtered,
		orders.filter((o) => o.payment_status === 'Unpaid').length
	);
	assert.equal(
		queryRecords(orders, { filters: { customer_id: ['cus-001'] } }, ordFields).filtered,
		14
	);

	// Two-Element confirm delete, row action, and empty/option templates.
	assert.match(directory, /data-ashlar-confirm\b/);
	assert.match(directory, /data-ashlar-confirm-idle/);
	assert.match(directory, /data-ashlar-confirm-active/);
	assert.match(directory, /data-ashlar-table-row-action="delete"/);
	assert.match(directory, /data-ashlar-template="orders-empty"/);
	assert.match(directory, /data-ashlar-template="orders-empty-filtered"/);
	assert.match(directory, /data-ashlar-template="order-customer-option"/);
});

test('Phase 5 shared form has one #order-form, repeater contract, validation keys, and 5 summary KPIs', () => {
	const partials = readdirSync(new URL('../partials/orders/', import.meta.url))
		.filter((file) => file.endsWith('.html'))
		.map((file) => read('partials/orders/' + file));
	const html = [shell, ...partials].join('\n');

	assert.equal([...html.matchAll(/<form\b[^>]*\bid="order-form"/g)].length, 1);

	const openTag = formPartial.match(/<form\b[^>]*\bid="order-form"[^>]*>/)[0];
	assert.doesNotMatch(openTag, /data-ashlar-validate\b/, 'data-ashlar-validate must live on controls, not <form>');
	assert.doesNotMatch(openTag, /data-ashlar-data-coordinator-scope\b/);
	assert.match(openTag, /data-ashlar-form\b/);
	assert.match(openTag, /data-ashlar-autosave="meridian-order-form"/);
	assert.match(openTag, /data-ashlar-form-action-edit="\/orders\/:id"/);

	assert.match(formPartial, /<select\b[^>]*name="customer_id"[^>]*data-ashlar-options="customers"[^>]*data-ashlar-options-label="company_name"/);

	const repeaterOpen = formPartial.match(/<div\b[^>]*data-ashlar-repeater="order_items"[^>]*>/)[0];
	assert.match(repeaterOpen, /data-ashlar-repeater-min="1"/);
	assert.match(repeaterOpen, /data-ashlar-repeater-reindex\b/);
	assert.match(formPartial, /data-ashlar-repeater-add-for="order-items-repeater"/);
	const rowTemplate = formPartial.match(/<template\b[^>]*data-ashlar-template="order_items"[^>]*>([\s\S]*?)<\/template>/)[1];
	assert.match(rowTemplate, /data-ashlar-options="products"/);

	for (const errKey of ['order_number_taken', 'customer_suspended', 'delivery_before_created', 'product_inactive']) {
		assert.ok(formPartial.includes('data-ashlar-validate-error="' + errKey + '"'), 'Missing validation error key ' + errKey);
	}

	const summarySection = formPartial.match(/<section\b[^>]*\bid="order-form-summary"[^>]*>([\s\S]*?)<\/section>/)[1];
	assert.equal([...summarySection.matchAll(/<article\b[^>]*data-ashlar-stat-card\b/g)].length, 5);
});

test('Phase 5 detail tabs, KPIs, workflow actions, related views, and route-scoped overlays', () => {
	for (const panel of ['items', 'payments', 'activity']) {
		assert.ok(detail.includes('href="#order-tabs:' + panel + '"'));
		assert.ok(detail.includes('data-ashlar-panel="' + panel + '"'));
	}

	const kpiSection = detail.match(/<section\b[^>]*\bid="order-kpis"[^>]*>([\s\S]*?)<\/section>/)[1];
	assert.equal([...kpiSection.matchAll(/<article\b[^>]*data-ashlar-stat-card\b/g)].length, 5);

	for (const status of ['Approved', 'Processing', 'Completed', 'Cancelled']) {
		assert.ok(detail.includes('data-meridian-order-status="' + status + '"'), 'Missing status button for ' + status);
	}
	assert.ok(detail.includes('href="/payments?order_id={{id}}#payment-modal"'));
	assert.match(detail, /data-ashlar-list="order-detail"/);
	assert.match(detail, /data-ashlar-table="order-line-items"/);
	assert.match(detail, /data-ashlar-table="order-payments"/);
	assert.match(detail, /data-ashlar-table="order-activity"/);
	assert.match(detail, /data-ashlar-template="order-detail-empty"/);
	assert.match(detail, /data-ashlar-template="order-detail-empty-filtered"/);

	const routes = [...shell.matchAll(/<template\b[^>]*data-ashlar-include="partials\/orders\/shared\.html"[^>]*>/g)];
	assert.deepEqual(
		routes.map(([tag]) => tag.match(/data-ashlar-route="([^"]+)"/)[1]).sort(),
		['/orders', '/orders/:id', '/orders/:id/edit', '/orders/new']
	);
	for (const [tag] of routes) assert.match(tag, /data-ashlar-route-target="order-overlays"/);
	assert.doesNotMatch(shell.match(/<div\b[^>]*\bid="order-overlays"[^>]*>/)[0], /data-ashlar-route-keep/);

	assert.match(shared, /id="order-dict"/);
	for (const key of [
		'order-blocked-message',
		'order-suspended-message',
		'order-inactive-product-message',
		'order-empty-items-message'
	]) {
		assert.ok(shared.includes('data-meridian-dict="' + key + '"'), 'Missing dict key ' + key);
	}
});

test('Phase 5 coordinator follows §9.5 contract with CQS events and no anti-Ashlar hacks', () => {
	const source = read('coordinators/orders-coordinator.js');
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
		'ashlar-data-coordinator:request-bulk-delete',
		'ashlar-validate:set-custom',
		'ashlar-validate:clear-custom'
	]) {
		assert.ok(source.includes(evt), 'Missing expected event ' + evt);
	}
});
