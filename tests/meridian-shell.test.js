import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { VALID_ATTRIBUTES } from '@livenetworks/ashlar/components/debug/src/generated-attributes.js';
import { planRegions, normalizeBase, stripBase, toAbsoluteUrl } from '@livenetworks/ashlar/components/router/src/router-model.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const INDEX_HTML = path.join(APP_DIR, 'index.html');

function walkFiles(dir, ext) {
	const out = [];
	if (!fs.existsSync(dir)) return out;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...walkFiles(full, ext));
		else if (entry.name.endsWith(ext)) out.push(full);
	}
	return out;
}

test('Meridian Operations Phase 1: all data-ashlar-include partials exist and have no outer <template> wrapper', () => {
	const html = fs.readFileSync(INDEX_HTML, 'utf8');
	assert.match(html, /<base\s+href="\/">/i, 'Standalone index.html must use <base href="/">');

	const includeMatches = [...html.matchAll(/data-ashlar-include="([^"]+)"/g)].map((m) => m[1]);
	assert.ok(includeMatches.length >= 20, `Expected >= 20 includes (shell + routes), got ${includeMatches.length}`);

	for (const relPath of includeMatches) {
		const fullPath = path.join(APP_DIR, relPath);
		assert.ok(fs.existsSync(fullPath), `Missing include partial: ${relPath}`);
		const content = fs.readFileSync(fullPath, 'utf8').trim();
		assert.ok(content.length > 0, `Empty include partial: ${relPath}`);
		assert.ok(
			!/^<template\b/i.test(content),
			`Partial ${relPath} must contain direct inner HTML, not an outer <template> wrapper`
		);
	}
});

test('Meridian Operations Phase 1: all data-ashlar-* attributes are in VALID_ATTRIBUTES and *-for IDs resolve', () => {
	const indexHtml = fs.readFileSync(INDEX_HTML, 'utf8');
	const shellHtml = walkFiles(path.join(APP_DIR, 'partials', 'shell'), '.html')
		.map((f) => fs.readFileSync(f, 'utf8'))
		.join('\n');
	const partialFiles = walkFiles(path.join(APP_DIR, 'partials'), '.html');
	const allHtmlFiles = [INDEX_HTML, ...partialFiles];

	for (const file of allHtmlFiles) {
		const content = fs.readFileSync(file, 'utf8');
		const attrMatches = [...content.matchAll(/\b(data-ashlar-[a-z0-9-]+)(?=[\s=>/])/g)].map((m) => m[1]);
		for (const attr of attrMatches) {
			assert.ok(
				VALID_ATTRIBUTES.has(attr),
				`Unknown Ashlar attribute "${attr}" in ${path.relative(APP_DIR, file)}`
			);
		}
	}

	const globalIds = new Set(
		[...(indexHtml + '\n' + shellHtml).matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])
	);

	for (const file of allHtmlFiles) {
		const content = fs.readFileSync(file, 'utf8');
		const localIds = new Set([...content.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
		const forMatches = [...content.matchAll(/\bdata-ashlar-[a-z0-9-]+-for="([^"]+)"/g)];
		for (const m of forMatches) {
			const targetId = m[1];
			assert.ok(
				globalIds.has(targetId) || localIds.has(targetId),
				`Unresolved ${m[0]} target in ${path.relative(APP_DIR, file)}`
			);
		}
	}
});

test('Meridian Operations Phase 1: SCSS has zero raw hex colors, builds dist/, and ships only shell-coordinator.js', () => {
	const scssFiles = walkFiles(path.join(APP_DIR, 'scss'), '.scss');
	assert.ok(scssFiles.length >= 3, 'Expected scss/main.scss, _layout.scss, and _components.scss');

	for (const file of scssFiles) {
		const scss = fs.readFileSync(file, 'utf8');
		const stripped = scss.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
		assert.equal(
			/#[0-9a-fA-F]{3,8}\b/.test(stripped),
			false,
			`Raw hex color literal found in ${path.relative(APP_DIR, file)}`
		);
	}

	for (const rel of ['dist/app.css', 'dist/ashlar.css', 'dist/ashlar.iife.js']) {
		const full = path.join(APP_DIR, rel);
		assert.ok(fs.existsSync(full), `Expected built asset ${rel}`);
		assert.ok(fs.statSync(full).size > 0, `Expected non-empty ${rel}`);
	}

	const jsFiles = walkFiles(path.join(APP_DIR, 'coordinators'), '.js');
	assert.deepEqual(
		jsFiles.map((f) => path.relative(APP_DIR, f).replace(/\\/g, '/')),
		['coordinators/shell-coordinator.js'],
		'Phase 1 must ship only coordinators/shell-coordinator.js'
	);

	const coordSrc = fs.readFileSync(jsFiles[0], 'utf8');
	assert.match(coordSrc, /ashlar-router:navigated/);
	assert.match(coordSrc, /ashlar-dropdown:request-close/);
	assert.match(coordSrc, /ashlar-popover:request-close/);
	assert.match(coordSrc, /ashlar-toggle:request-close/);
});

test('Meridian Operations Phase 1: router root base normalization and keep-region planning work across routes', () => {
	const base = normalizeBase('/');
	assert.equal(base, '');
	assert.equal(stripBase('/', base), '/');
	assert.equal(stripBase('/customers/cus-001', base), '/customers/cus-001');
	assert.equal(toAbsoluteUrl('/orders/new', base), '/orders/new');

	const headerTpl = {};
	const sidebarTpl = {};
	const notifTpl = {};
	const dashTpl = {};
	const customersTpl = {};

	const bootPlan = planRegions([
		{ regionKey: '__primary__', match: { route: { templateNode: dashTpl }, params: {} }, targetEl: {}, hasKeep: false, hasHydrate: false, hasChildren: false, mountedTemplate: null },
		{ regionKey: 'app-header', match: { route: { templateNode: headerTpl }, params: {} }, targetEl: {}, hasKeep: true, hasHydrate: false, hasChildren: false, mountedTemplate: null },
		{ regionKey: 'main-sidebar', match: { route: { templateNode: sidebarTpl }, params: {} }, targetEl: {}, hasKeep: true, hasHydrate: false, hasChildren: false, mountedTemplate: null },
		{ regionKey: 'app-notifications', match: { route: { templateNode: notifTpl }, params: {} }, targetEl: {}, hasKeep: true, hasHydrate: false, hasChildren: false, mountedTemplate: null }
	], { hasPrimaryRegion: true, primaryMatch: { route: { templateNode: dashTpl }, params: {} } });

	assert.equal(bootPlan.notFound, false);
	assert.equal(bootPlan.swaps.length, 4);

	const navPlan = planRegions([
		{ regionKey: '__primary__', match: { route: { templateNode: customersTpl }, params: {} }, targetEl: {}, hasKeep: false, hasHydrate: false, hasChildren: true, mountedTemplate: dashTpl },
		{ regionKey: 'app-header', match: { route: { templateNode: headerTpl }, params: {} }, targetEl: {}, hasKeep: true, hasHydrate: false, hasChildren: true, mountedTemplate: headerTpl },
		{ regionKey: 'main-sidebar', match: { route: { templateNode: sidebarTpl }, params: {} }, targetEl: {}, hasKeep: true, hasHydrate: false, hasChildren: true, mountedTemplate: sidebarTpl },
		{ regionKey: 'app-notifications', match: { route: { templateNode: notifTpl }, params: {} }, targetEl: {}, hasKeep: true, hasHydrate: false, hasChildren: true, mountedTemplate: notifTpl }
	], { hasPrimaryRegion: true, primaryMatch: { route: { templateNode: customersTpl }, params: {} } });

	assert.equal(navPlan.notFound, false);
	assert.deepEqual(navPlan.clears, []);
	assert.equal(navPlan.swaps.length, 1);
	assert.equal(navPlan.swaps[0].regionKey, '__primary__');
});
