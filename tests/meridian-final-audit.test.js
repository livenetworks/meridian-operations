import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { VALID_ATTRIBUTES } from '@livenetworks/ashlar/components/debug/src/generated-attributes.js';
import { ENTITIES } from '../models/persistence-model.js';
import { ALLOWED_DATA_SOURCES } from './meridian-allowed-sources.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const INDEX_HTML = path.join(APP_DIR, 'index.html');
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const STATIC_RUNTIME_ASSETS = ['index.html', 'assets', 'coordinators', 'data', 'models', 'partials'];
const PUBLIC_DIST_ASSETS = ['ashlar.css', 'ashlar.iife.js', 'app.css'];

const EXPECTED_SHELL_TARGETS = ['app-header', 'main-sidebar', 'app-notifications', 'app-system-dialogs'];
const EXPECTED_OVERLAY_COUNTS = {
	'customer-overlays': 2,
	'product-overlays': 2,
	'order-overlays': 4,
	'payment-overlays': 2,
	'employee-overlays': 2,
	'project-overlays': 2
};
const EXPECTED_PRIMARY_ROUTES = [
	'/',
	'/customers',
	'/customers/:id',
	'/products',
	'/products/:id',
	'/orders',
	'/orders/new',
	'/orders/:id',
	'/orders/:id/edit',
	'/payments',
	'/payments/:id',
	'/projects',
	'/projects/:id',
	'/employees',
	'/employees/:id',
	'/reports'
];

function walkFiles(dir, ext = null) {
	const out = [];
	if (!fs.existsSync(dir)) return out;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...walkFiles(full, ext));
		else if (!ext || entry.name.endsWith(ext)) out.push(full);
	}
	return out.sort();
}

function stripComments(src) {
	return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function extractBalancedObject(src, startIdx) {
	const braceStart = src.indexOf('{', startIdx);
	if (braceStart === -1) return null;
	let depth = 0;
	for (let i = braceStart; i < src.length; i++) {
		if (src[i] === '{') depth++;
		else if (src[i] === '}' && --depth === 0) {
			return { text: src.slice(braceStart, i + 1), end: i + 1 };
		}
	}
	return null;
}

function collectRelFiles(baseDir, entries) {
	const out = [];
	for (const entry of entries) {
		const full = path.join(baseDir, entry);
		assert.ok(fs.existsSync(full), `Missing path during public/ sync check: ${full}`);
		const stat = fs.statSync(full);
		if (stat.isFile()) out.push(entry);
		else if (stat.isDirectory()) {
			for (const f of walkFiles(full)) out.push(path.relative(baseDir, f).replace(/\\/g, '/'));
		}
	}
	return out.sort();
}

test('Phase 11 Audit: index.html declares all 35 route templates (4 keep-region shell, 14 overlays, 16 routes + * fallback)', () => {
	const html = fs.readFileSync(INDEX_HTML, 'utf8');
	const templates = [...html.matchAll(/<template\b[^>]*\bdata-ashlar-route="([^"]+)"[^>]*>/g)].map((m) => {
		const tag = m[0];
		const route = m[1];
		const target = tag.match(/\bdata-ashlar-route-target="([^"]+)"/)?.[1] || '';
		const include = tag.match(/\bdata-ashlar-include="([^"]+)"/)?.[1] || '';
		return { route, target, include };
	});

	assert.equal(templates.length, 35, `Expected exactly 35 route templates in index.html, got ${templates.length}`);

	const shellTemplates = templates.filter((t) => EXPECTED_SHELL_TARGETS.includes(t.target));
	assert.equal(shellTemplates.length, 4, 'Expected 4 keep-region shell templates');
	assert.deepEqual(shellTemplates.map((t) => t.target).sort(), [...EXPECTED_SHELL_TARGETS].sort());
	for (const t of shellTemplates) assert.equal(t.route, '*');

	const overlayTargets = Object.keys(EXPECTED_OVERLAY_COUNTS);
	const overlayTemplates = templates.filter((t) => overlayTargets.includes(t.target));
	assert.equal(overlayTemplates.length, 14, 'Expected 14 route-scoped overlay templates');
	for (const [target, expectedCount] of Object.entries(EXPECTED_OVERLAY_COUNTS)) {
		const actual = overlayTemplates.filter((t) => t.target === target).length;
		assert.equal(actual, expectedCount, `Expected ${expectedCount} overlay templates for #${target}, got ${actual}`);
	}

	const primaryTemplates = templates.filter((t) => !t.target);
	assert.equal(primaryTemplates.length, 17, 'Expected 16 primary routes + 1 * fallback');

	const primaryRoutes = primaryTemplates.filter((t) => t.route !== '*').map((t) => t.route);
	assert.deepEqual(primaryRoutes, EXPECTED_PRIMARY_ROUTES, 'Primary SPA route table mismatch');

	const fallback = primaryTemplates.find((t) => t.route === '*');
	assert.ok(fallback, 'Missing * fallback route template');
	assert.equal(fallback.include, 'partials/not-found.html');

	for (const t of templates) {
		assert.ok(t.include && fs.existsSync(path.join(APP_DIR, t.include)), `Missing include partial: ${t.include}`);
	}
});

test('Phase 11 Audit: all HTML data-ashlar-* attributes are in VALID_ATTRIBUTES, all *-source/*-store names are in ALLOWED_DATA_SOURCES, and SCSS property values have zero raw hex colors', () => {
	const htmlFiles = [INDEX_HTML, ...walkFiles(path.join(APP_DIR, 'partials'), '.html')];
	const seenSources = new Set();

	for (const file of htmlFiles) {
		const rel = path.relative(APP_DIR, file);
		const content = fs.readFileSync(file, 'utf8');

		for (const m of content.matchAll(/\b(data-ashlar-[a-z0-9-]+)(?=[\s=>/])/g)) {
			assert.ok(VALID_ATTRIBUTES.has(m[1]), `Unknown Ashlar attribute "${m[1]}" in ${rel}`);
		}

		for (const m of content.matchAll(/\b(data-ashlar-[a-z0-9-]+-(?:source|store))="([^"]*)"/g)) {
			const attrName = m[1];
			if (attrName === 'data-ashlar-data-store') continue;
			const val = m[2].trim();
			assert.ok(val.length > 0, `Empty ${attrName} in ${rel}`);
			assert.ok(ALLOWED_DATA_SOURCES.has(val), `Unexpected data source "${val}" in ${attrName} (${rel})`);
			seenSources.add(val);
		}
	}

	assert.deepEqual([...seenSources].sort(), [...ALLOWED_DATA_SOURCES].sort(), 'HTML sources and ALLOWED_DATA_SOURCES must match exactly (25 names)');

	const scssFiles = walkFiles(path.join(APP_DIR, 'scss'), '.scss');
	assert.ok(scssFiles.length >= 3, 'Expected SCSS files in scss/');
	for (const file of scssFiles) {
		const rel = path.relative(APP_DIR, file);
		const stripped = stripComments(fs.readFileSync(file, 'utf8'));
		assert.equal(
			/:\s*[^;{}]*#[0-9a-fA-F]{3,8}\b/.test(stripped),
			false,
			`Raw hex color literal found in CSS/SCSS property declaration in ${rel}`
		);
	}
});

test('Phase 11 Audit: all 17 coordinator modules and 8 pure domain models satisfy §9.5 and Two-Tier invariants', () => {
	const coordDir = path.join(APP_DIR, 'coordinators');
	const coordFiles = fs.readdirSync(coordDir).filter((f) => f.endsWith('.js')).sort();
	assert.equal(coordFiles.length, 17, `Expected 17 JS files in coordinators/, got ${coordFiles.length}`);

	const registeredFiles = coordFiles.filter((f) => !f.startsWith('_'));
	const helperFiles = coordFiles.filter((f) => f.startsWith('_'));
	assert.equal(registeredFiles.length, 15, `Expected 15 registered coordinators, got ${registeredFiles.length}`);
	assert.deepEqual(helperFiles, ['_rollup-runner.js', '_ui-helpers.js']);

	for (const file of coordFiles) {
		const raw = fs.readFileSync(path.join(coordDir, file), 'utf8');
		const code = stripComments(raw);
		assert.equal(/\bdocument\./.test(code), false, `Forbidden document.* access in coordinators/${file}`);
		assert.equal(/\bcreateElement\b|\.innerHTML\b/.test(code), false, `Forbidden DOM construction/innerHTML in coordinators/${file}`);
		assert.equal(/\bclearAll\b/.test(code), false, `Forbidden global clearAll() call in coordinators/${file}`);

		if (code.includes('ashlar-toast:enqueue')) {
			assert.ok(code.includes('../models/messages.js'), `coordinators/${file} emits toast without importing models/messages.js`);
			let idx = 0;
			while ((idx = code.indexOf('ashlar-toast:enqueue', idx)) !== -1) {
				const obj = extractBalancedObject(code, idx);
				assert.ok(obj, `Unbalanced toast payload object in coordinators/${file}`);
				assert.equal(
					/(?:title|message)\s*:\s*['"`]/.test(obj.text),
					false,
					`Hardcoded UI string in toast payload of coordinators/${file}: ${obj.text}`
				);
				idx = obj.end;
			}
		}
	}

	for (const file of registeredFiles) {
		const raw = fs.readFileSync(path.join(coordDir, file), 'utf8');
		const code = stripComments(raw);
		assert.match(raw, /§9\.5[\s\S]*1\)[\s\S]*2\)[\s\S]*3\)[\s\S]*4\)[\s\S]*5\)/, `Missing §9.5 1)-5) header in coordinators/${file}`);
		assert.ok(code.includes("'use strict'"), `Missing 'use strict' IIFE in coordinators/${file}`);
		assert.ok(code.includes('registerComponent('), `Missing registerComponent( in coordinators/${file}`);
		assert.ok(code.includes('destroy'), `Missing destroy lifecycle in coordinators/${file}`);
	}

	const modelDir = path.join(APP_DIR, 'models');
	const modelFiles = fs.readdirSync(modelDir).filter((f) => f.endsWith('.js')).sort();
	assert.equal(modelFiles.length, 8, `Expected 8 pure domain models in models/, got ${modelFiles.length}`);
	for (const file of modelFiles) {
		const code = stripComments(fs.readFileSync(path.join(modelDir, file), 'utf8'));
		assert.equal(
			/\b(document|window|indexedDB|localStorage)\b/.test(code),
			false,
			`Forbidden browser/DOM/storage global in pure model models/${file}`
		);
	}
});

test('Phase 11 Audit: public/ static deploy mirror matches source runtime and built dist assets', (t) => {
	if (!fs.existsSync(PUBLIC_DIR)) {
		t.skip('public/ directory not built yet; run npm run build to verify sync');
		return;
	}

	const srcFiles = collectRelFiles(APP_DIR, STATIC_RUNTIME_ASSETS);
	const pubFiles = collectRelFiles(PUBLIC_DIR, STATIC_RUNTIME_ASSETS);
	assert.deepEqual(pubFiles, srcFiles, 'public/ runtime file tree differs from source');

	for (const rel of srcFiles) {
		const srcBuf = fs.readFileSync(path.join(APP_DIR, rel));
		const pubBuf = fs.readFileSync(path.join(PUBLIC_DIR, rel));
		assert.ok(srcBuf.equals(pubBuf), `public/${rel} is out of sync with ${rel}`);
	}

	for (const file of PUBLIC_DIST_ASSETS) {
		const distBuf = fs.readFileSync(path.join(APP_DIR, 'dist', file));
		const pubBuf = fs.readFileSync(path.join(PUBLIC_DIR, 'dist', file));
		assert.ok(distBuf.equals(pubBuf), `public/dist/${file} is out of sync with dist/${file}`);
	}
});

test('Phase 11 Audit: README.md documents all 10 meridian_* stores, primary routes, Demo Reset, and verification scripts', () => {
	const readme = fs.readFileSync(path.join(APP_DIR, 'README.md'), 'utf8');
	for (const entity of ENTITIES) {
		assert.ok(readme.includes('meridian_' + entity), `README.md missing store ID meridian_${entity}`);
	}
	for (const route of ['/customers', '/products', '/orders', '/orders/new', '/payments', '/projects', '/employees', '/reports']) {
		assert.ok(readme.includes(route), `README.md missing route ${route}`);
	}
	for (const token of ['#reset-demo-modal', 'npm run build', 'npm test', 'npm run test:headless', 'npm run test:final']) {
		assert.ok(readme.includes(token), `README.md missing anchor "${token}"`);
	}
});
