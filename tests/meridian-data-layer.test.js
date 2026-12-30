import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDBFactory } from 'fake-indexeddb';

import {
	parseSeedRecords,
	decorateRecords,
	queryRecords
} from '@livenetworks/ashlar/components/data-store/src/data-store-model.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const INDEX_HTML = path.join(APP_DIR, 'index.html');
const DATA_DIR = path.join(APP_DIR, 'data');
const COORD_DIR = path.join(APP_DIR, 'coordinators');
const SYSTEM_HTML = path.join(APP_DIR, 'partials', 'shell', 'system.html');

const EXPECTED_COUNTS = {
	customers: 32,
	product_categories: 8,
	products: 85,
	orders: 120,
	order_items: 420,
	payments: 90,
	employees: 12,
	projects: 8,
	tasks: 65,
	activity_logs: 150
};

const ENTITY_PREFIXES = {
	customers: 'cus',
	product_categories: 'cat',
	products: 'prd',
	orders: 'ord',
	order_items: 'itm',
	payments: 'pay',
	employees: 'emp',
	projects: 'prj',
	tasks: 'tsk',
	activity_logs: 'act'
};

const EXPECTED_COORDINATORS = [
	'local-persistence.js',
	'demo-reset.js',
	'relations-coordinator.js',
	'catalog-rollups.js',
	'ledger-rollups.js',
	'delivery-rollups.js',
	'activity-logger.js'
];

function round2(n) {
	return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function loadSeedDatasetFromJsonFiles() {
	const dataset = {};
	for (const entity of Object.keys(EXPECTED_COUNTS)) {
		const jsonFile = path.join(DATA_DIR, `${entity}.json`);
		assert.ok(fs.existsSync(jsonFile), `Missing static JSON seed file: data/${entity}.json`);
		const raw = fs.readFileSync(jsonFile, 'utf8');
		const parsed = parseSeedRecords(raw);
		assert.ok(Array.isArray(parsed), `Invalid JSON seed array in data/${entity}.json`);
		dataset[entity] = parsed;
	}
	return dataset;
}

test('Phase 2 Architecture: 10 api-connector + data-store pairs and 7 idiomatic Ashlar registerComponent coordinators', () => {
	const indexHtml = fs.readFileSync(INDEX_HTML, 'utf8');
	const systemHtml = fs.readFileSync(SYSTEM_HTML, 'utf8');

	// All 10 coordinators + namespaced meridian_* stores + api-connectors declared outside #app-outlet
	for (const entity of Object.keys(EXPECTED_COUNTS)) {
		const id = ['customers', 'products', 'product_categories', 'orders', 'payments', 'employees', 'projects', 'tasks'].includes(entity) ? entity : entity + '-coordinator';
		const coordRe = new RegExp('data-ashlar-data-coordinator="' + entity + '"[^>]*id="' + id + '"');
		const storeRe = new RegExp(`<li\\s+data-ashlar-data-store[\\s\\S]*?id="meridian_${entity}"[\\s\\S]*?data-ashlar-data-store-stale="never"[\\s\\S]*?><\\/li>`);
		const connRe = new RegExp(`<li\\s+data-ashlar-api-connector[\\s\\S]*?data-ashlar-api-base-url="data"[\\s\\S]*?data-ashlar-api-path="\\/${entity}\\.json"\\s*><\\/li>`);
		assert.match(indexHtml, coordRe, `Missing data-coordinator for ${entity}`);
		assert.match(indexHtml, storeRe, `Missing namespaced data-store (id="meridian_${entity}", stale="never") for ${entity}`);
		assert.match(indexHtml, connRe, `Missing api-connector pointing to data/${entity}.json`);
	}

	// Verify all 7 small, single-responsibility Ashlar coordinators
	for (const fileName of EXPECTED_COORDINATORS) {
		const fullPath = path.join(COORD_DIR, fileName);
		assert.ok(fs.existsSync(fullPath), `Expected coordinator file coordinators/${fileName}`);
		const src = fs.readFileSync(fullPath, 'utf8');

		assert.match(src, /§9\.5/, `${fileName} must carry §9.5 5-point documentation`);
		assert.match(src, /\bregisterComponent\s*\(/, `${fileName} must register via Ashlar registerComponent()`);
		assert.match(src, /\bdefineAttrs\s*\(/, `${fileName} must bind typed attributes via defineAttrs()`);
		assert.match(src, /\battrSpec\s*\(/, `${fileName} must declare an ATTRIBUTES contract via attrSpec()`);
		assert.match(src, /\.prototype\.destroy\s*=\s*function\b/, `${fileName} must implement prototype.destroy()`);

		const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
		assert.equal(/\bdocument\.(addEventListener|getElementById|querySelector|querySelectorAll|createElement)\b/.test(codeOnly), false,
			`${fileName} must be strictly subtree-scoped to this.dom (no document.* queries/listeners or createElement)`);
		assert.equal(/\bwindow\.Meridian/.test(codeOnly), false,
			`${fileName} must not pollute window with global Meridian singletons`);
		assert.equal(/\.clearAll\s*\(/.test(codeOnly), false,
			`${fileName} must never invoke global ashlarDataStore.clearAll() (preserve co-hosted app stores)`);
	}

	// Reset modal & authored HTML dictionaries (Zero Display Text in JS)
	assert.match(
		systemHtml,
		/<dialog\s+class="ashlar-modal"\s+data-ashlar-modal\s+id="reset-demo-modal"[^>]*>\s*<form\b/,
		'#reset-demo-modal must be an .ashlar-modal dialog with a direct <form> child'
	);
	assert.match(systemHtml, /<ul\s+id="meridian-data-dict"\s+hidden>/, 'Missing #meridian-data-dict');
	assert.match(indexHtml, /data-meridian-dict="activity-created"/, 'Missing activity-logger HTML dictionary in #meridian-data-layer');
	for (const key of ['stock-in_stock', 'stock-low_stock', 'stock-out_of_stock']) {
		assert.match(indexHtml, new RegExp(`data-meridian-dict="${key}"`), `Missing ${key} dictionary entry in #meridian-data-layer`);
	}
	assert.match(indexHtml, /data-ashlar-hash="products-search"/, 'Missing hash-backed search host on products coordinator');
	assert.match(indexHtml, /data-ashlar-hash="categories-search"/, 'Missing hash-backed search host on product_categories coordinator');
	assert.match(indexHtml, /data-ashlar-hash="orders-search"/, 'Missing hash-backed search host on orders coordinator');
	assert.match(indexHtml, /data-ashlar-hash="employees-search"/, 'Missing hash-backed search host on employees coordinator');
	assert.match(indexHtml, /data-ashlar-hash="projects-search"/, 'Missing hash-backed search host on projects coordinator');
	assert.match(indexHtml, /data-ashlar-hash="tasks-search"/, 'Missing hash-backed search host on tasks coordinator');
});

test('Phase 2 Seed Dataset: exact 990 records across 10 JSON files with canonical string IDs and unique business keys', () => {
	const dataset = loadSeedDatasetFromJsonFiles();
	let total = 0;

	for (const [entity, expectedCount] of Object.entries(EXPECTED_COUNTS)) {
		assert.equal(dataset[entity].length, expectedCount, `Expected ${expectedCount} records in ${entity}.json`);
		total += dataset[entity].length;

		const prefix = ENTITY_PREFIXES[entity];
		const seenIds = new Set();
		for (const rec of dataset[entity]) {
			assert.equal(typeof rec.id, 'string', `${entity} record id must be string`);
			assert.match(rec.id, new RegExp(`^${prefix}-\\d{3}$`), `Invalid ID format ${rec.id} in ${entity}`);
			assert.equal(seenIds.has(rec.id), false, `Duplicate primary key ${rec.id} in ${entity}`);
			seenIds.add(rec.id);
		}
	}

	assert.equal(total, 990, 'Total seed record count across all 10 JSON files must equal 990');
	assert.equal(new Set(dataset.products.map((p) => p.sku.toLowerCase())).size, 85, 'All 85 products must have unique SKUs');
	assert.equal(new Set(dataset.product_categories.map((c) => c.name.toLowerCase())).size, 8, 'All 8 product categories must have unique names');
	assert.equal(new Set(dataset.orders.map((o) => o.order_number)).size, 120, 'All 120 orders must have unique order_number');
	assert.equal(new Set(dataset.payments.map((p) => p.payment_number)).size, 90, 'All 90 payments must have unique payment_number');
});

test('Phase 2 Referential Integrity: 0 orphan foreign keys and 0 employee hierarchy cycles', () => {
	const ds = loadSeedDatasetFromJsonFiles();
	const byId = Object.fromEntries(
		Object.entries(ds).map(([entity, list]) => [entity, new Map(list.map((r) => [r.id, r]))])
	);

	for (const prd of ds.products) {
		assert.ok(byId.product_categories.has(prd.category_id), `Orphan product.category_id ${prd.category_id} on ${prd.id}`);
	}
	for (const ord of ds.orders) {
		assert.ok(byId.customers.has(ord.customer_id), `Orphan order.customer_id ${ord.customer_id} on ${ord.id}`);
	}
	for (const itm of ds.order_items) {
		assert.ok(byId.orders.has(itm.order_id), `Orphan order_item.order_id ${itm.order_id} on ${itm.id}`);
		assert.ok(byId.products.has(itm.product_id), `Orphan order_item.product_id ${itm.product_id} on ${itm.id}`);
	}
	for (const pay of ds.payments) {
		const ord = byId.orders.get(pay.order_id);
		assert.ok(ord, `Orphan payment.order_id ${pay.order_id} on ${pay.id}`);
		assert.ok(byId.customers.has(pay.customer_id), `Orphan payment.customer_id ${pay.customer_id} on ${pay.id}`);
		assert.equal(pay.customer_id, ord.customer_id, `Payment ${pay.id} customer_id must match order ${ord.id} customer_id`);
		assert.ok(pay.amount > 0, `Payment ${pay.id} must have amount > 0`);
		if (ord.status === 'Cancelled') {
			assert.notEqual(pay.status, 'Completed', `Cancelled order ${ord.id} must not hold Completed payment ${pay.id}`);
		}
	}
	for (const emp of ds.employees) {
		if (emp.manager_id !== null) {
			assert.ok(byId.employees.has(emp.manager_id), `Orphan employee.manager_id ${emp.manager_id} on ${emp.id}`);
			assert.notEqual(emp.manager_id, emp.id, `Employee ${emp.id} cannot manage themselves`);
			const visited = new Set([emp.id]);
			let cur = byId.employees.get(emp.manager_id);
			while (cur) {
				assert.equal(visited.has(cur.id), false, `Cycle detected in employee management chain starting at ${emp.id}`);
				visited.add(cur.id);
				cur = cur.manager_id ? byId.employees.get(cur.manager_id) : null;
			}
		}
	}
	for (const prj of ds.projects) {
		assert.ok(byId.customers.has(prj.customer_id), `Orphan project.customer_id ${prj.customer_id} on ${prj.id}`);
		assert.ok(byId.employees.has(prj.manager_id), `Orphan project.manager_id ${prj.manager_id} on ${prj.id}`);
		assert.ok(prj.due_date >= prj.start_date, `Project ${prj.id} due_date must be >= start_date`);
	}
	for (const tsk of ds.tasks) {
		assert.ok(byId.projects.has(tsk.project_id), `Orphan task.project_id ${tsk.project_id} on ${tsk.id}`);
		if (tsk.assignee_id !== null) {
			assert.ok(byId.employees.has(tsk.assignee_id), `Orphan task.assignee_id ${tsk.assignee_id} on ${tsk.id}`);
		}
		assert.ok(tsk.due_date >= tsk.start_date, `Task ${tsk.id} due_date must be >= start_date`);
	}
	for (const act of ds.activity_logs) {
		assert.ok(byId.employees.has(act.actor_employee_id), `Orphan activity_log.actor_employee_id ${act.actor_employee_id} on ${act.id}`);
		assert.ok(byId[act.entity_type]?.has(act.entity_id), `Orphan activity_log.entity_id ${act.entity_id} in ${act.entity_type}`);
	}
});

test('Phase 2 Mandatory §6 Scenarios & 100% Mathematical Consistency across all 990 records', () => {
	const ds = loadSeedDatasetFromJsonFiles();

	// Catalog rollups invariant
	for (const prd of ds.products) {
		const expectedState = prd.stock_qty === 0 ? 'out_of_stock' : (prd.stock_qty <= prd.min_stock_qty ? 'low_stock' : 'in_stock');
		assert.equal(prd.stock_state, expectedState, `Product ${prd.id} stock_state mismatch`);
	}
	for (const cat of ds.product_categories) {
		const count = ds.products.filter((p) => p.category_id === cat.id).length;
		assert.equal(cat.products_count, count, `Category ${cat.id} products_count mismatch`);
	}

	// Order items & orders & customers financial rollups invariant
	for (const ord of ds.orders) {
		const items = ds.order_items.filter((i) => i.order_id === ord.id);
		for (const itm of items) {
			assert.equal(itm.line_total, round2(itm.quantity * itm.unit_price * (1 - itm.discount_pct / 100)));
		}
		const subtotal = round2(items.reduce((s, i) => s + i.line_total, 0));
		const tax = round2(subtotal * 0.18);
		const total = round2(subtotal + tax);
		const ordPays = ds.payments.filter((p) => p.order_id === ord.id);
		const paid = round2(ordPays.filter((p) => p.status === 'Completed').reduce((s, p) => s + p.amount, 0));
		const refunded = round2(ordPays.filter((p) => p.status === 'Refunded').reduce((s, p) => s + p.amount, 0));
		const outstanding = ord.status === 'Cancelled' ? 0 : round2(total - paid);

		assert.equal(ord.items_count, items.length);
		assert.equal(ord.subtotal, subtotal);
		assert.equal(ord.tax, tax);
		assert.equal(ord.total, total);
		assert.equal(ord.paid_amount, paid);
		assert.equal(ord.refunded_amount, refunded);
		assert.equal(ord.outstanding_amount, outstanding);
	}

	for (const cus of ds.customers) {
		const cusOrders = ds.orders.filter((o) => o.customer_id === cus.id);
		const active = cusOrders.filter((o) => o.status !== 'Cancelled');
		assert.equal(cus.orders_count, cusOrders.length);
		assert.equal(cus.total_ordered, round2(active.reduce((s, o) => s + o.total, 0)));
		assert.equal(cus.total_paid, round2(active.reduce((s, o) => s + o.paid_amount, 0)));
		assert.equal(cus.open_receivables, round2(active.reduce((s, o) => s + o.outstanding_amount, 0)));
	}

	// Projects & employees operational rollups invariant
	for (const prj of ds.projects) {
		const pTasks = ds.tasks.filter((t) => t.project_id === prj.id);
		const completed = pTasks.filter((t) => t.status === 'Completed').length;
		assert.equal(prj.tasks_count, pTasks.length);
		assert.equal(prj.completed_tasks_count, completed);
		assert.equal(prj.progress, Math.round((completed / pTasks.length) * 100));
	}

	for (const emp of ds.employees) {
		const eTasks = ds.tasks.filter((t) => t.assignee_id === emp.id);
		assert.equal(emp.active_tasks_count, eTasks.filter((t) => t.status !== 'Completed').length);
		assert.equal(emp.completed_tasks_count, eTasks.filter((t) => t.status === 'Completed').length);
	}

	// Accounting identity
	const completedPaymentsSum = round2(ds.payments.filter((p) => p.status === 'Completed').reduce((s, p) => s + p.amount, 0));
	const activeOrdersPaidSum = round2(ds.orders.filter((o) => o.status !== 'Cancelled').reduce((s, o) => s + o.paid_amount, 0));
	const customersPaidSum = round2(ds.customers.reduce((s, c) => s + c.total_paid, 0));
	assert.equal(completedPaymentsSum, activeOrdersPaidSum);
	assert.equal(activeOrdersPaidSum, customersPaidSum);

	// Mandatory §6 scenarios
	assert.equal(ds.customers.find((c) => c.id === 'cus-001').orders_count, 14);
	assert.ok(ds.orders.filter((o) => o.customer_id === 'cus-002' && o.outstanding_amount > 0).length >= 4);
	assert.equal(ds.customers.find((c) => c.id === 'cus-003').status, 'Suspended');
	assert.ok(ds.customers.find((c) => c.id === 'cus-004').credit_limit >= 500000);
	assert.equal(ds.customers.find((c) => c.id === 'cus-032').orders_count, 0);
	assert.equal(ds.orders.find((o) => o.id === 'ord-001').items_count, 12);
	assert.equal(ds.projects.find((p) => p.id === 'prj-001').progress, 75);
	assert.ok(ds.projects.find((p) => p.id === 'prj-002').overdue_tasks_count > 0);
	assert.equal(ds.projects.find((p) => p.id === 'prj-003').progress, 100);
	assert.equal(ds.projects.find((p) => p.id === 'prj-004').status, 'On Hold');
	assert.ok(ds.products.some((p) => p.stock_state === 'low_stock'));
	assert.ok(ds.products.some((p) => p.stock_state === 'out_of_stock'));
	assert.ok(ds.employees.some((e) => e.workload_level === 'Overloaded'));
	assert.ok(ds.employees.some((e) => e.active_tasks_count === 0 && e.completed_tasks_count === 0));
});

test('Phase 2 Ashlar Query Pipeline & fake-indexeddb Persistence + Atomic Reset', async () => {
	const seed = loadSeedDatasetFromJsonFiles();

	const customerLookup = new Map(seed.customers.map((c) => [c.id, c]));
	const queriedOrders = queryRecords(
		seed.orders,
		{ filters: { customer_id: ['cus-001'] }, sort: { field: 'total', direction: 'desc' } },
		['id', 'order_number', 'customer_id', 'status', 'notes']
	);
	assert.equal(queriedOrders.filtered, 14);
	const decorated = decorateRecords(queriedOrders.records, {
		customer_name: (r) => customerLookup.get(r.customer_id)?.company_name || ''
	});
	assert.equal(decorated[0].customer_name, 'Nordic Steelworks Logistics AB');

	const idb = new IDBFactory();
	const entities = Object.keys(EXPECTED_COUNTS);

	function openTestDb() {
		return new Promise((resolve, reject) => {
			const req = idb.open('ashlar_data_store', 1);
			req.onupgradeneeded = () => {
				const db = req.result;
				db.createObjectStore('_meta', { keyPath: 'key' });
				for (const name of entities) db.createObjectStore(name, { keyPath: 'id' });
			};
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => reject(req.error);
		});
	}

	async function syncIfUncached(db, dataset) {
		for (const name of entities) {
			const meta = await new Promise((resolve, reject) => {
				const tx = db.transaction('_meta', 'readonly');
				const r = tx.objectStore('_meta').get(name);
				r.onsuccess = () => resolve(r.result || null);
				r.onerror = () => reject(r.error);
			});
			if (!meta || !meta.has_cache) {
				await new Promise((resolve, reject) => {
					const tx = db.transaction([name, '_meta'], 'readwrite');
					for (const rec of dataset[name]) tx.objectStore(name).put(structuredClone(rec));
					tx.objectStore('_meta').put({ key: name, schema_version: '1.0', has_cache: true, record_count: dataset[name].length });
					tx.oncomplete = () => resolve();
					tx.onabort = () => reject(tx.error);
				});
			}
		}
	}

	const db1 = await openTestDb();
	await syncIfUncached(db1, seed);
	await new Promise((resolve, reject) => {
		const tx = db1.transaction('customers', 'readwrite');
		tx.objectStore('customers').put({ ...seed.customers[0], company_name: 'Nordic Steelworks Persisted AB' });
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error);
	});
	db1.close();

	const db2 = await openTestDb();
	await syncIfUncached(db2, seed);
	const persisted = await new Promise((resolve) => {
		const r = db2.transaction('customers', 'readonly').objectStore('customers').get('cus-001');
		r.onsuccess = () => resolve(r.result);
	});
	assert.equal(persisted.company_name, 'Nordic Steelworks Persisted AB');

	await new Promise((resolve, reject) => {
		const tx = db2.transaction([...entities, '_meta'], 'readwrite');
		for (const name of [...entities, '_meta']) tx.objectStore(name).clear();
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error);
	});
	await syncIfUncached(db2, seed);
	const restored = await new Promise((resolve) => {
		const r = db2.transaction('customers', 'readonly').objectStore('customers').get('cus-001');
		r.onsuccess = () => resolve(r.result);
	});
	assert.equal(restored.company_name, 'Nordic Steelworks Logistics AB');
	db2.close();
});
