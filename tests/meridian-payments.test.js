import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { queryRecords } from '@livenetworks/ashlar/components/data-store/src/data-store-model.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const directory = read('partials/payments/index.html');
const shared = read('partials/payments/shared.html');
const detail = read('partials/payments/detail.html');
const shell = read('index.html');
const payments = JSON.parse(read('data/payments.json'));

test('Phase 6 directory has search, 2 filter sentinels, all sorts, queryRecords sanity, confirm delete, and templates', () => {
	assert.match(directory, /data-ashlar-search-for="payments"/);
	assert.match(directory, /data-ashlar-search-clear-for="payments"/);

	// Exactly 2 filter reset sentinels (status, method), each with filter-key and filter-reset.
	const resetInputs = [...directory.matchAll(/<input\b[^>]*data-ashlar-filter-reset[^>]*>/g)].map((m) => m[0]);
	assert.equal(resetInputs.length, 2);
	const resetKeys = resetInputs.map((input) => {
		const m = input.match(/data-ashlar-filter-key="([^"]+)"/);
		assert.ok(m, 'Missing data-ashlar-filter-key on reset sentinel: ' + input);
		return m[1];
	}).sort();
	assert.deepEqual(resetKeys, ['method', 'status']);

	// Sort controls on stored fields with hash="payments-sort" and every record owns those fields.
	const expectedSortFields = ['payment_number', 'payment_date', 'amount', 'method', 'status', 'reference_number'];
	const sortTags = [...directory.matchAll(/<ul\b[^>]*data-ashlar-sort="payments"[^>]*>/g)].map((m) => m[0]);
	const sortFields = sortTags.map((tag) => {
		assert.match(tag, /data-ashlar-hash="payments-sort"/);
		return tag.match(/data-ashlar-sort-field="([^"]+)"/)[1];
	});
	for (const field of expectedSortFields) {
		assert.ok(sortFields.includes(field), 'Missing payment sort control for ' + field);
		assert.ok(payments.every((p) => Object.hasOwn(p, field)), 'Missing field on payment record: ' + field);
	}

	// queryRecords sanity checks against data/payments.json.
	const payStore = shell.match(/<li\b[^>]*\bid="meridian_payments"[^>]*>/)[0];
	const payFields = payStore.match(/data-ashlar-data-store-search-fields="([^"]+)"/)[1].split(',');
	for (const status of ['Pending', 'Completed', 'Failed', 'Refunded']) {
		assert.equal(
			queryRecords(payments, { filters: { status: [status] } }, payFields).filtered,
			payments.filter((p) => p.status === status).length
		);
	}
	for (const method of ['Bank Transfer', 'Cash', 'Card']) {
		assert.equal(
			queryRecords(payments, { filters: { method: [method] } }, payFields).filtered,
			payments.filter((p) => p.method === method).length
		);
	}

	// Two-Element confirm delete, row action, and empty templates.
	assert.match(directory, /data-ashlar-confirm\b/);
	assert.match(directory, /data-ashlar-confirm-idle/);
	assert.match(directory, /data-ashlar-confirm-active/);
	assert.match(directory, /data-ashlar-table-row-action="delete"/);
	assert.match(directory, /data-ashlar-template="payments-empty"/);
	assert.match(directory, /data-ashlar-template="payments-empty-filtered"/);
});

test('Phase 6 shared modal has one #payment-form with direct form child, autosave, options, validation keys, and dictionary', () => {
	const partials = readdirSync(new URL('../partials/payments/', import.meta.url))
		.filter((file) => file.endsWith('.html'))
		.map((file) => read('partials/payments/' + file));
	const html = [shell, ...partials].join('\n');

	assert.equal([...html.matchAll(/<form\b[^>]*\bid="payment-form"/g)].length, 1);
	assert.match(shared, /<dialog\b[^>]*class="ashlar-modal"[^>]*\bid="payment-modal"[^>]*>\s*<form\b/);

	const openTag = shared.match(/<form\b[^>]*\bid="payment-form"[^>]*>/)[0];
	assert.doesNotMatch(openTag, /data-ashlar-validate\b/, 'data-ashlar-validate must live on controls, not <form>');
	assert.match(openTag, /data-ashlar-form="payment-form"/);
	assert.match(openTag, /data-ashlar-data-coordinator-scope="payments"/);
	assert.match(openTag, /data-ashlar-autosave="meridian-payment-form"/);
	assert.match(openTag, /data-ashlar-form-action-edit="\/payments\/:id"/);

	assert.match(shared, /<select\b[^>]*name="order_id"[^>]*data-ashlar-options="orders"[^>]*data-ashlar-options-label="payment_option_label"/);
	assert.match(shared, /<select\b[^>]*\bid="payment-method"[^>]*name="method"/);
	assert.match(shared, /<input\b[^>]*name="customer_id"[^>]*\bid="payment-customer-id"/);
	assert.doesNotMatch(shared, /id="payment-open-orders-only"/);
	assert.doesNotMatch(shared, /id="payment-order-context"/);

	for (const errKey of ['payment_number_taken', 'amount_positive', 'overpayment', 'order_cancelled']) {
		assert.ok(shared.includes('data-ashlar-validate-error="' + errKey + '"'), 'Missing validation error key ' + errKey);
	}

	assert.match(shared, /id="payment-dict"/);
	for (const key of [
		'payment-created-title',
		'payment-created-message',
		'payment-updated-title',
		'payment-deleted-title',
		'payment-completed-title',
		'payment-refunded-title',
		'payment-overpayment-message',
		'payment-cancelled-message',
		'payment-amount-message',
		'payment-duplicate-message',
		'payment-missing-title',
		'payment-error-title'
	]) {
		assert.ok(shared.includes('data-meridian-dict="' + key + '"'), 'Missing dict key ' + key);
	}
});

test('Phase 6 detail KPIs, quick actions, tabs, related views, missing templates, and route-scoped overlays', () => {
	const kpiSection = detail.match(/<section\b[^>]*\bid="payment-kpis"[^>]*>([\s\S]*?)<\/section>/)[1];
	assert.equal([...kpiSection.matchAll(/<article\b[^>]*data-ashlar-stat-card\b/g)].length, 4);

	for (const panel of ['history', 'activity']) {
		assert.ok(detail.includes('href="#payment-tabs:' + panel + '"'));
		assert.ok(detail.includes('data-ashlar-panel="' + panel + '"'));
	}

	assert.ok(detail.includes('data-meridian-payment-status="Completed"'));
	assert.ok(detail.includes('data-meridian-payment-status="Refunded"'));
	assert.ok(detail.includes('data-meridian-payment-delete="{{id}}"'));
	assert.match(detail, /data-ashlar-list="payment-detail"/);
	assert.match(detail, /data-ashlar-table="payment-order-history"/);
	assert.match(detail, /data-ashlar-table="payment-activity"/);
	assert.match(detail, /data-ashlar-template="payment-detail-empty"/);
	assert.match(detail, /data-ashlar-template="payment-detail-empty-filtered"/);

	const routes = [...shell.matchAll(/<template\b[^>]*data-ashlar-include="partials\/payments\/shared\.html"[^>]*>/g)];
	assert.deepEqual(
		routes.map(([tag]) => tag.match(/data-ashlar-route="([^"]+)"/)[1]).sort(),
		['/payments', '/payments/:id']
	);
	for (const [tag] of routes) assert.match(tag, /data-ashlar-route-target="payment-overlays"/);
	assert.doesNotMatch(shell.match(/<div\b[^>]*\bid="payment-overlays"[^>]*>/)[0], /data-ashlar-route-keep/);
});

test('Phase 6 coordinator follows §9.5 contract with CQS events and no anti-Ashlar hacks', () => {
	const source = read('coordinators/payments-coordinator.js');
	const lineCount = source.trimEnd().split(/\r?\n/).length;
	assert.ok(lineCount <= 240, 'Expected lean payments-coordinator.js <= 240 lines, got ' + lineCount);
	assert.match(source, /§9\.5/);
	assert.match(source, /\bregisterComponent\s*\(/);
	assert.match(source, /\bdefineAttrs\s*\(/);
	assert.match(source, /\battrSpec\s*\(/);
	assert.match(source, /\.prototype\.destroy\s*=\s*function\b/);

	const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
	assert.doesNotMatch(code, /\bdocument\.|\.createElement\s*\(|\.innerHTML\s*=|\.insertAdjacentHTML\s*\(/);
	assert.doesNotMatch(code, /\.ashlarDataStore\.(?:create|update|delete|clearAll)\s*\(/);

	for (const evt of [
		'ashlar-data-coordinator:request-update',
		'ashlar-data-coordinator:request-delete',
		'ashlar-validate:set-custom',
		'ashlar-validate:clear-custom',
		'ashlar-toast:enqueue'
	]) {
		assert.ok(source.includes(evt), 'Missing expected event ' + evt);
	}
});
