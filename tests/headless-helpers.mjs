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

export async function waitForDataLayerReady(page) {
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

export async function launchDemo(label) {
	const executablePath = BROWSER_CANDIDATES.find((p) => fs.existsSync(p));
	assert.ok(executablePath, 'No Chrome/Edge executable found for headless verification');

	const target = await resolveBaseUrl();
	console.log(`[${label}] testing against ${target.url} via ${executablePath}`);

	const browser = await puppeteer.launch({
		executablePath,
		headless: true,
		args: [
			'--no-sandbox',
			'--disable-setuid-sandbox',
			'--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND'
		]
	});
	return { browser, target };
}
