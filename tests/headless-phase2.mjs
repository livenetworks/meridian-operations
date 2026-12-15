import assert from 'node:assert/strict';
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { createAppServer } from '../server.mjs';

const BROWSER_CANDIDATES = [
	'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
	'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
	'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
	'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];

const ENTITIES = [
	'customers',
	'product_categories',
	'products',
	'orders',
	'order_items',
	'payments',
	'employees',
	'projects',
	'tasks',
	'activity_logs'
];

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
	activity_logs: 150,
	total: 990
};

async function resolveBaseUrl() {
	// Always spin up an isolated ephemeral localhost origin so IndexedDB starts clean and reproducible
	const server = createAppServer();
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const addr = server.address();
	return {
		url: `http://127.0.0.1:${addr.port}/`,
		close: () => new Promise((resolve) => server.close(resolve))
	};
}

async function waitForDataLayerReady(page) {
	await page.waitForSelector('#meridian-data-layer[data-meridian-local-persistence-state="ready"]', { timeout: 15000 });
	await page.evaluate(async () => {
		const layer = document.getElementById('meridian-data-layer');
		const catalog = document.getElementById('meridian-catalog-domain');
		const ledger = document.getElementById('meridian-ledger-domain');
		const delivery = document.getElementById('meridian-delivery-domain');

		for (let round = 0; round < 4; round++) {
			await Promise.all([
				layer?.meridianLocalPersistence?.settled,
				catalog?.meridianCatalogRollups?.settled,
				ledger?.meridianLedgerRollups?.settled,
				delivery?.meridianDeliveryRollups?.settled,
				layer?.meridianActivityLogger?.settled,
				layer?.meridianRelations?.settled
			]);
		}

		const anims = document.getAnimations ? document.getAnimations({ subtree: true }) : [];
		await Promise.all(anims.map((a) => a.finished.catch(() => {})));
	});
}

async function readStoreCounts(page) {
	return page.evaluate(async (entities) => {
		const counts = {};
		let total = 0;
		for (const name of entities) {
			const store = document.getElementById('meridian_' + name)?.ashlarDataStore;
			const c = store ? await store.count() : 0;
			counts[name] = c;
			total += c;
		}
		counts.total = total;
		return counts;
	}, ENTITIES);
}

async function run() {
	const executablePath = BROWSER_CANDIDATES.find((p) => fs.existsSync(p));
	assert.ok(executablePath, 'No Chrome/Edge executable found for headless verification');

	const target = await resolveBaseUrl();
	console.log(`[headless-phase2] testing against ${target.url} via ${executablePath}`);

	const browser = await puppeteer.launch({
		executablePath,
		headless: true,
		args: [
			'--no-sandbox',
			'--disable-setuid-sandbox',
			'--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND'
		]
	});

	const consoleErrors = [];
	const pageErrors = [];
	const failedHttpRequests = [];
	let jsonFetches = [];

	try {
		const page = await browser.newPage();
		await page.setViewport({ width: 1440, height: 900 });

		page.on('console', (msg) => {
			if (msg.type() === 'error') {
				const text = msg.text();
				if (text.includes('ERR_NAME_NOT_RESOLVED')) return;
				consoleErrors.push(text);
			}
		});
		page.on('pageerror', (err) => {
			pageErrors.push(err.message || String(err));
		});
		page.on('response', (res) => {
			const url = res.url();
			const pathname = new URL(url).pathname;
			if (pathname.includes('/data/') && pathname.endsWith('.json')) {
				jsonFetches.push({ url, status: res.status() });
			}
			if (url.startsWith(target.url) && res.status() >= 400) {
				failedHttpRequests.push({ url, status: res.status() });
			}
		});

		// Pre-seed a co-hosted foreign Ashlar app Object Store (`cohosted_admin_tenants`) inside
		// the shared `ashlar_data_store` IndexedDB database on a static non-HTML URL of the same origin
		await page.goto(target.url + 'assets/favicon.svg', { waitUntil: 'domcontentloaded' });
		await page.evaluate(async () => {
			await new Promise((resolve, reject) => {
				const req = indexedDB.open('ashlar_data_store', 1);
				req.onupgradeneeded = () => {
					const db = req.result;
					if (!db.objectStoreNames.contains('_meta')) db.createObjectStore('_meta', { keyPath: 'key' });
					if (!db.objectStoreNames.contains('cohosted_admin_tenants')) {
						db.createObjectStore('cohosted_admin_tenants', { keyPath: 'id' });
					}
				};
				req.onsuccess = () => {
					const db = req.result;
					const tx = db.transaction(['cohosted_admin_tenants', '_meta'], 'readwrite');
					tx.objectStore('cohosted_admin_tenants').put({ id: 'ten-001', name: 'Co-Hosted Admin Tenant' });
					tx.objectStore('_meta').put({ key: 'cohosted_admin_tenants', schema_version: '1.0', has_cache: true, record_count: 1 });
					tx.oncomplete = () => { db.close(); resolve(); };
					tx.onabort = () => { db.close(); reject(tx.error); };
				};
				req.onerror = () => reject(req.error);
			});

			localStorage.setItem('ashlar-autosave:/admin/tenants:foreign-tenant-form', JSON.stringify({ name: 'Keep Foreign Draft' }));
			localStorage.setItem('ashlar-autosave:/customers:meridian-customer-form', JSON.stringify({ company_name: 'Meridian Draft To Purge' }));
		});

		jsonFetches = [];
		failedHttpRequests.length = 0;
		consoleErrors.length = 0;

		await page.goto(target.url, { waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);

		// Verify all 7 coordinators mounted via registerComponent and no global pollution exists
		const mountedInstances = await page.evaluate(() => ({
			demoReset: Boolean(document.getElementById('meridian-shell')?.meridianDemoReset),
			localPersistence: Boolean(document.getElementById('meridian-data-layer')?.meridianLocalPersistence),
			relations: Boolean(document.getElementById('meridian-data-layer')?.meridianRelations),
			activityLogger: Boolean(document.getElementById('meridian-data-layer')?.meridianActivityLogger),
			catalogRollups: Boolean(document.getElementById('meridian-catalog-domain')?.meridianCatalogRollups),
			ledgerRollups: Boolean(document.getElementById('meridian-ledger-domain')?.meridianLedgerRollups),
			deliveryRollups: Boolean(document.getElementById('meridian-delivery-domain')?.meridianDeliveryRollups),
			noGlobalPollution: typeof window.MeridianData === 'undefined' && typeof window.MeridianDataModel === 'undefined'
		}));
		for (const [key, val] of Object.entries(mountedInstances)) {
			assert.equal(val, true, `Expected ${key} === true`);
		}
		assert.equal(jsonFetches.length, 10, `Expected 10 api-connector GET fetches for data/*.json on initial boot, got ${jsonFetches.length}`);
		console.log('  [ok] All 7 Ashlar coordinators mounted and api-connector fetched all 10 data/*.json files');

		// 1. Verify all 10 isolated `meridian_*` stores initialized with exact 990 records
		const counts = await readStoreCounts(page);
		assert.deepEqual(counts, EXPECTED_COUNTS, 'Initial IndexedDB store counts must equal exact 990 baseline');
		console.log('  [ok] All 10 isolated meridian_* IndexedDB stores hydrated with 990 records');

		// 2. Verify cross-store setPresenters directly via storeEl.ashlarDataStore.getById()
		const domainProbe = await page.evaluate(async () => {
			const byId = (entity, id) => document.getElementById('meridian_' + entity).ashlarDataStore.getById(id);
			const [ord001, prd001, prj001, emp002, act001] = await Promise.all([
				byId('orders', 'ord-001'),
				byId('products', 'prd-001'),
				byId('projects', 'prj-001'),
				byId('employees', 'emp-002'),
				byId('activity_logs', 'act-001')
			]);
			return { ord001, prd001, prj001, emp002, act001 };
		});
		assert.equal(domainProbe.ord001.items_count, 12);
		assert.equal(domainProbe.ord001.customer_name, 'Nordic Steelworks Logistics AB');
		assert.equal(domainProbe.prd001.category_name, 'Industrial Automation');
		assert.equal(domainProbe.prj001.progress, 75);
		assert.equal(domainProbe.emp002.manager_name, 'Elena Kostova');
		assert.ok(domainProbe.act001.actor_name.length > 0);
		console.log('  [ok] Cross-store relational setPresenters verified');

		// 3. Open #system-info-modal and verify live [data-ashlar-stat="<entity>"] counters bind to coordinator names
		await page.click('#app-header a[href="#system-info-modal"]');
		await page.waitForFunction(() => {
			const dlg = document.getElementById('system-info-modal');
			const stat = dlg && dlg.querySelector('[data-ashlar-stat="order_items"]');
			return dlg && dlg.open && stat && stat.textContent.trim() === '420';
		}, { timeout: 5000 });
		await page.click('#system-info-modal button[data-ashlar-modal-close]');
		await page.waitForFunction(() => !document.getElementById('system-info-modal').open, { timeout: 5000 });
		console.log('  [ok] #system-info-modal live data-ashlar-stat counters verified');

		// 4. Mutate across Ledger, Delivery, and Catalog subtrees via official CQS events
		const beforeMut = await page.evaluate(async () => {
			const byId = (entity, id) => document.getElementById('meridian_' + entity).ashlarDataStore.getById(id);
			const allTasks = (await document.getElementById('meridian_tasks').ashlarDataStore.getAll({})).data;
			const openPrj1Task = allTasks.find((t) => t.project_id === 'prj-001' && t.status !== 'Completed');
			return {
				ord001: await byId('orders', 'ord-001'),
				pay001: await byId('payments', 'pay-001'),
				openTask: openPrj1Task,
				assignee: await byId('employees', openPrj1Task.assignee_id)
			};
		});

		await page.evaluate((openTaskId) => {
			const send = (entity, op, detail) => {
				document.getElementById(entity + '-coordinator').dispatchEvent(
					new CustomEvent('ashlar-data-coordinator:request-' + op, { bubbles: true, detail })
				);
			};
			send('customers', 'update', { id: 'cus-001', data: { company_name: 'Nordic Steelworks Reloaded AB' } });
			send('payments', 'update', { id: 'pay-001', data: { status: 'Refunded' } });
			send('tasks', 'update', { id: openTaskId, data: { status: 'Completed' } });
			send('products', 'update', { id: 'prd-001', data: { stock_qty: '0' } });
			send('customers', 'create', {
				data: {
					company_name: 'Baltic Precision Logistics OU',
					contact_person: 'Kati Tamm',
					email: 'ops@baltic-precision.example',
					country: 'Estonia',
					city: 'Tallinn',
					credit_limit: '150000'
				}
			});
		}, beforeMut.openTask.id);

		await waitForDataLayerReady(page);

		const afterMut = await page.evaluate(async (assigneeId) => {
			const byId = (entity, id) => document.getElementById('meridian_' + entity).ashlarDataStore.getById(id);
			return {
				cus001: await byId('customers', 'cus-001'),
				cus033: await byId('customers', 'cus-033'),
				ord001: await byId('orders', 'ord-001'),
				prd001: await byId('products', 'prd-001'),
				prj001: await byId('projects', 'prj-001'),
				assignee: await byId('employees', assigneeId)
			};
		}, beforeMut.assignee.id);
		const countsAfterMut = await readStoreCounts(page);

		assert.equal(afterMut.cus001.company_name, 'Nordic Steelworks Reloaded AB');
		assert.equal(afterMut.ord001.customer_name, 'Nordic Steelworks Reloaded AB');
		assert.equal(afterMut.ord001.paid_amount, Math.round((beforeMut.ord001.paid_amount - beforeMut.pay001.amount) * 100) / 100);
		assert.equal(afterMut.prd001.stock_state, 'out_of_stock');
		assert.equal(afterMut.prj001.progress, 88);
		assert.equal(afterMut.assignee.active_tasks_count, beforeMut.assignee.active_tasks_count - 1);
		assert.ok(afterMut.cus033, 'Created customer must be swapped to cus-033 via data-coordinator');
		assert.equal(afterMut.cus033.credit_limit, 150000);
		assert.equal(countsAfterMut.customers, 33);
		assert.equal(countsAfterMut.activity_logs, 155, '5 business mutations must append exactly 5 activity_logs (0 spurious rollup logs)');
		console.log('  [ok] Catalog, Ledger, Delivery rollups, native id-swap, and Activity Logger verified');

		// 5. Delete newly created highest-ID record `cus-033`, reload, create another customer -> must allocate `cus-034`!
		await page.evaluate(() => {
			document.getElementById('customers-coordinator').dispatchEvent(
				new CustomEvent('ashlar-data-coordinator:request-delete', { bubbles: true, detail: { id: 'cus-033' } })
			);
		});
		await waitForDataLayerReady(page);

		jsonFetches = [];
		await page.reload({ waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);

		assert.equal(jsonFetches.length, 0, `Expected 0 data/*.json fetches on reload with stale="never", got ${jsonFetches.length}`);

		await page.evaluate(() => {
			document.getElementById('customers-coordinator').dispatchEvent(
				new CustomEvent('ashlar-data-coordinator:request-create', {
					bubbles: true,
					detail: {
						data: {
							company_name: 'Adriatic Industrial Freight d.o.o.',
							contact_person: 'Marko Horvat',
							email: 'ops@adriatic-freight.example',
							country: 'Croatia',
							city: 'Rijeka',
							credit_limit: '90000'
						}
					}
				})
			);
		});
		await waitForDataLayerReady(page);

		const afterReloadAndCreate = await page.evaluate(async () => {
			const byId = (entity, id) => document.getElementById('meridian_' + entity).ashlarDataStore.getById(id);
			return {
				cus001: await byId('customers', 'cus-001'),
				cus033: await byId('customers', 'cus-033'),
				cus034: await byId('customers', 'cus-034'),
				ord001: await byId('orders', 'ord-001'),
				prj001: await byId('projects', 'prj-001')
			};
		});
		assert.equal(afterReloadAndCreate.cus001.company_name, 'Nordic Steelworks Reloaded AB');
		assert.equal(afterReloadAndCreate.ord001.customer_name, 'Nordic Steelworks Reloaded AB');
		assert.equal(afterReloadAndCreate.cus033, null, 'Deleted cus-033 must never be resurrected or reused');
		assert.ok(afterReloadAndCreate.cus034, 'Post-reload customer creation must advance high-water mark to cus-034');
		assert.equal(afterReloadAndCreate.prj001.progress, 88);
		console.log('  [ok] Reload persistence (0 fetches) and monotonic deleted-ID high-water mark (cus-034) verified');

		// 6. Open #reset-demo-modal, confirm Demo Reset -> verify Meridian restores 990 records WHILE preserving co-hosted app data!
		jsonFetches = [];
		await page.click('#app-header a[href="#reset-demo-modal"]');
		await page.waitForFunction(() => {
			const dlg = document.getElementById('reset-demo-modal');
			return dlg && dlg.open && location.hash === '#reset-demo-modal';
		}, { timeout: 5000 });

		await page.click('#confirm-reset-demo-btn');
		await page.waitForFunction(() => {
			const dlg = document.getElementById('reset-demo-modal');
			const toast = document.querySelector('[data-ashlar-toast-item]');
			return dlg && !dlg.open && toast && toast.textContent.includes('990');
		}, { timeout: 10000 });
		await waitForDataLayerReady(page);

		assert.equal(jsonFetches.length, 10, `Expected 10 api-connector GET fetches during Demo Reset, got ${jsonFetches.length}`);
		assert.deepEqual(await readStoreCounts(page), EXPECTED_COUNTS);

		const isolationCheck = await page.evaluate(async () => {
			const foreignRecord = await new Promise((resolve, reject) => {
				const req = indexedDB.open('ashlar_data_store');
				req.onsuccess = () => {
					const db = req.result;
					const tx = db.transaction('cohosted_admin_tenants', 'readonly');
					const getReq = tx.objectStore('cohosted_admin_tenants').get('ten-001');
					getReq.onsuccess = () => { db.close(); resolve(getReq.result || null); };
					getReq.onerror = () => { db.close(); reject(getReq.error); };
				};
				req.onerror = () => reject(req.error);
			});
			return {
				foreignRecord,
				foreignDraft: localStorage.getItem('ashlar-autosave:/admin/tenants:foreign-tenant-form'),
				meridianDraft: localStorage.getItem('ashlar-autosave:/customers:meridian-customer-form'),
				meridianSeq: localStorage.getItem('meridian:id-seq')
			};
		});

		assert.deepEqual(isolationCheck.foreignRecord, { id: 'ten-001', name: 'Co-Hosted Admin Tenant' },
			'Demo Reset must NOT wipe co-hosted Object Stores inside ashlar_data_store');
		assert.equal(isolationCheck.foreignDraft, JSON.stringify({ name: 'Keep Foreign Draft' }),
			'Demo Reset must NOT delete non-Meridian ashlar-autosave:* keys');
		assert.equal(isolationCheck.meridianDraft, null,
			'Demo Reset must purge Meridian ashlar-autosave:*:meridian-* drafts');
		console.log('  [ok] Multi-app IndexedDB Object Store & localStorage autosave isolation verified during Demo Reset');

		await page.reload({ waitUntil: 'domcontentloaded' });
		await waitForDataLayerReady(page);

		assert.deepEqual(await readStoreCounts(page), EXPECTED_COUNTS);
		const afterResetReload = await page.evaluate(async () => {
			const byId = (entity, id) => document.getElementById('meridian_' + entity).ashlarDataStore.getById(id);
			return {
				cus001: await byId('customers', 'cus-001'),
				cus033: await byId('customers', 'cus-033'),
				cus034: await byId('customers', 'cus-034'),
				prj001: await byId('projects', 'prj-001')
			};
		});
		assert.equal(afterResetReload.cus001.company_name, 'Nordic Steelworks Logistics AB');
		assert.equal(afterResetReload.cus033, null);
		assert.equal(afterResetReload.cus034, null);
		assert.equal(afterResetReload.prj001.progress, 75);
		console.log('  [ok] Post-reset reload verified exact 990 baseline restoration');

		assert.deepEqual(failedHttpRequests, [], `Unexpected HTTP 4xx/5xx responses: ${JSON.stringify(failedHttpRequests)}`);
		assert.deepEqual(consoleErrors, [], `Unexpected console.error messages: ${JSON.stringify(consoleErrors)}`);
		assert.deepEqual(pageErrors, [], `Unexpected pageerror exceptions: ${JSON.stringify(pageErrors)}`);
		console.log('  [ok] 0 HTTP errors, 0 console.error, and 0 pageerror confirmed');
	} finally {
		await browser.close();
		await target.close();
	}
}

run().catch((err) => {
	console.error('[headless-phase2] FAILED:', err);
	process.exit(1);
});
