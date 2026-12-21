import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { queryRecords } from '@livenetworks/ashlar/components/data-store/src/data-store-model.js';
import { createDefaults } from '../models/persistence-model.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const directory = read('partials/products/index.html');
const detail = read('partials/products/detail.html');
const shared = read('partials/products/shared.html');
const shell = read('index.html');
const products = JSON.parse(read('data/products.json'));
const categories = JSON.parse(read('data/product_categories.json'));

test('Phase 4 directory uses searchable fields, filter sentinels, and sortable stored values', () => {
	const prdStore = shell.match(/<li\b[^>]*\bid="meridian_products"[^>]*>/)[0];
	const prdFields = prdStore.match(/data-ashlar-data-store-search-fields="([^"]+)"/)[1].split(',');
	const prdSorts = [...directory.matchAll(/data-ashlar-sort="products"[^>]*data-ashlar-sort-field="([^"]+)"/g)].map((m) => m[1]);
	for (const field of ['name', 'sku', 'sale_price', 'cost_price', 'stock_qty', 'stock_state', 'status']) {
		assert.ok(prdSorts.includes(field), 'Missing product sort control for ' + field);
		assert.ok(products.every((p) => Object.hasOwn(p, field)));
	}

	const catStore = shell.match(/<li\b[^>]*\bid="meridian_product_categories"[^>]*>/)[0];
	const catFields = catStore.match(/data-ashlar-data-store-search-fields="([^"]+)"/)[1].split(',');
	const catSorts = [...directory.matchAll(/data-ashlar-sort="product_categories"[^>]*data-ashlar-sort-field="([^"]+)"/g)].map((m) => m[1]);
	for (const field of ['name', 'code', 'products_count']) {
		assert.ok(catSorts.includes(field), 'Missing category sort control for ' + field);
		assert.ok(categories.every((c) => Object.hasOwn(c, field)));
	}

	const lowStock = products.filter((p) => p.stock_state === 'low_stock');
	assert.equal(queryRecords(products, { filters: { stock_state: ['low_stock'] } }, prdFields).filtered, lowStock.length);
	const outOfStock = products.filter((p) => p.stock_state === 'out_of_stock');
	assert.equal(queryRecords(products, { filters: { stock_state: ['out_of_stock'] } }, prdFields).filtered, outOfStock.length);
	const inactive = products.filter((p) => p.status === 'Inactive');
	assert.equal(queryRecords(products, { filters: { status: ['Inactive'] } }, prdFields).filtered, inactive.length);
	assert.deepEqual(queryRecords(products, { search: products[0].sku.toLowerCase() }, prdFields).records.map((p) => p.id), [products[0].id]);
	const codeMatches = categories.filter((c) => catFields.some((f) => String(c[f] || '').toLowerCase().includes(categories[0].code.toLowerCase()))).map((c) => c.id);
	assert.deepEqual(queryRecords(categories, { search: categories[0].code }, catFields).records.map((c) => c.id), codeMatches);
	assert.ok(codeMatches.includes(categories[0].id));

	// Every filter reset sentinel must carry both data-ashlar-filter-key and data-ashlar-filter-reset.
	const resetInputs = [...directory.matchAll(/<input\b[^>]*data-ashlar-filter-reset[^>]*>/g)].map((m) => m[0]);
	assert.equal(resetInputs.length, 3);
	for (const input of resetInputs) {
		assert.match(input, /data-ashlar-filter-key="[^"]+"/);
	}
	assert.match(directory, /data-ashlar-template="products-empty-filtered"/);
	assert.match(directory, /data-ashlar-template="product-categories-empty-filtered"/);
	assert.match(directory, /data-ashlar-confirm-idle/);
	assert.match(directory, /data-ashlar-confirm-active/);
});

test('Phase 4 shares one product form and one category form without derived fields', () => {
	const partials = ['products', 'shell'].flatMap((dir) =>
		readdirSync(new URL('../partials/' + dir + '/', import.meta.url))
			.filter((file) => file.endsWith('.html'))
			.map((file) => read('partials/' + dir + '/' + file))
	);
	const html = [shell, ...partials].join('\n');

	assert.equal([...html.matchAll(/<dialog\b[^>]*\bid="product-modal"/g)].length, 1);
	assert.equal([...html.matchAll(/<form\b[^>]*\bid="product-form"/g)].length, 1);
	assert.equal([...html.matchAll(/<dialog\b[^>]*\bid="category-modal"/g)].length, 1);
	assert.equal([...html.matchAll(/<form\b[^>]*\bid="category-form"/g)].length, 1);

	const prdForm = shared.match(/<dialog\b[^>]*\bid="product-modal"[^>]*>\s*(<form\b[^>]*\bid="product-form"[^>]*>[\s\S]*?<\/form>)/)[1];
	const prdOpenTag = prdForm.match(/^<form\b[^>]*>/)[0];
	assert.doesNotMatch(prdOpenTag, /data-ashlar-validate/, 'data-ashlar-validate must live on controls, not <form>');
	assert.match(prdForm, /data-ashlar-data-coordinator-scope="products"/);
	assert.match(prdForm, /data-ashlar-autosave="meridian-product-form"/);
	assert.match(prdForm, /<select\b[^>]*name="category_id"[^>]*data-ashlar-options="product_categories"/);
	assert.match(prdForm, /data-ashlar-validate-error="sku_taken"/);
	const prdNames = new Set([...prdForm.matchAll(/\bname="([^"]+)"/g)].map((m) => m[1]));
	assert.equal(prdNames.has('stock_state'), false);
	for (const field of Object.keys(products[0]).filter((k) => k !== 'id' && k !== 'stock_state')) {
		assert.ok(prdNames.has(field), 'Missing product field ' + field);
	}
	assert.equal(createDefaults('products', 'prd-086').stock_state, 'out_of_stock');

	const catForm = shared.match(/<dialog\b[^>]*\bid="category-modal"[^>]*>\s*(<form\b[^>]*\bid="category-form"[^>]*>[\s\S]*?<\/form>)/)[1];
	const catOpenTag = catForm.match(/^<form\b[^>]*>/)[0];
	assert.doesNotMatch(catOpenTag, /data-ashlar-validate/, 'data-ashlar-validate must live on controls, not <form>');
	assert.match(catForm, /data-ashlar-data-coordinator-scope="product_categories"/);
	assert.match(catForm, /data-ashlar-autosave="meridian-category-form"/);
	assert.match(catForm, /data-ashlar-validate-error="name_taken"/);
	assert.match(catForm, /data-ashlar-validate-error="code_taken"/);
	const catNames = new Set([...catForm.matchAll(/\bname="([^"]+)"/g)].map((m) => m[1]));
	assert.equal(catNames.has('products_count'), false);
	for (const field of Object.keys(categories[0]).filter((k) => k !== 'id' && k !== 'products_count')) {
		assert.ok(catNames.has(field), 'Missing category field ' + field);
	}
});

test('Phase 4 keeps addressable tabs, semantic controls, and route-scoped overlays', () => {
	for (const panel of ['catalog', 'categories']) {
		assert.ok(directory.includes('href="#products-tabs:' + panel + '"'));
		assert.ok(directory.includes('data-ashlar-panel="' + panel + '"'));
	}
	for (const panel of ['overview', 'orders', 'activity']) {
		assert.ok(detail.includes('href="#product-tabs:' + panel + '"'));
		assert.ok(detail.includes('data-ashlar-panel="' + panel + '"'));
	}
	assert.match(directory, /data-ashlar-table-row-action="delete"/);
	assert.match(directory, /<menu>/);
	assert.match(directory, /#product-modal:{{id}}/);
	assert.match(directory, /#category-modal:{{id}}/);
	assert.match(detail, /data-ashlar-list="product-detail"/);
	assert.match(detail, /data-meridian-product-related="product_id"/);
	assert.match(detail, /data-meridian-product-related="entity_id"/);
	assert.match(detail, /#product-modal:{{id}}/);

	const routes = [...shell.matchAll(/<template\b[^>]*data-ashlar-include="partials\/products\/shared\.html"[^>]*>/g)];
	assert.deepEqual(routes.map(([tag]) => tag.match(/data-ashlar-route="([^"]+)"/)[1]).sort(), ['/products', '/products/:id']);
	for (const [tag] of routes) assert.match(tag, /data-ashlar-route-target="product-overlays"/);
	assert.doesNotMatch(shell.match(/<div\b[^>]*id="product-overlays"[^>]*>/)[0], /data-ashlar-route-keep/);
	assert.match(shared, /data-meridian-dict="product-blocked-message"/);
	assert.match(shared, /data-meridian-dict="category-blocked-message"/);
});

test('Phase 4 coordinator uses scoped event commands, no duplicate cache, and no anti-Ashlar hacks', () => {
	const source = read('coordinators/products-coordinator.js');
	assert.match(source, /§9\.5/);
	assert.match(source, /\bregisterComponent\s*\(/);
	assert.match(source, /\bdefineAttrs\s*\(/);
	assert.match(source, /\battrSpec\s*\(/);
	assert.match(source, /\.prototype\.destroy\s*=\s*function\b/);
	const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
	assert.doesNotMatch(code, /\bdocument\.|\.createElement\s*\(|\.innerHTML\s*=|\.insertAdjacentHTML\s*\(/);
	assert.doesNotMatch(code, /\.ashlarDataStore\.(?:create|update|delete|clearAll)\s*\(/);
	assert.doesNotMatch(code, /ashlar-options:set-data/);
	assert.match(code, /ashlar-data-coordinator:request-delete/);
	assert.match(code, /ashlar-validate:set-custom/);
	assert.match(code, /ashlar-validate:clear-custom/);
});
