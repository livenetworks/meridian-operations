import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sass from 'sass-embedded';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, 'dist');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SCSS_ENTRY = path.join(__dirname, 'scss', 'main.scss');
const CSS_OUT = path.join(DIST_DIR, 'app.css');
const STATIC_RUNTIME_ASSETS = ['index.html', 'assets', 'coordinators', 'data', 'models', 'partials'];
const PUBLIC_DIST_ASSETS = ['ashlar.css', 'ashlar.iife.js', 'app.css'];

function resolveAshlarDir() {
	const pkgDir = path.join(__dirname, 'node_modules', '@livenetworks', 'ashlar');
	if (fs.existsSync(pkgDir)) return pkgDir;
	const siblingDir = path.resolve(__dirname, '..', 'ln-ashlar');
	if (fs.existsSync(siblingDir)) return siblingDir;
	throw new Error('Could not locate @livenetworks/ashlar (run `npm install` first).');
}

function build() {
	const t0 = Date.now();
	const ashlarDir = resolveAshlarDir();
	const ashlarDist = path.join(ashlarDir, 'dist');

	fs.mkdirSync(DIST_DIR, { recursive: true });

	const distAssets = ['ashlar.css', 'ashlar.iife.js', 'ashlar-dev.css', 'ashlar-dev.iife.js'];
	for (const file of distAssets) {
		const src = path.join(ashlarDist, file);
		if (fs.existsSync(src)) {
			fs.copyFileSync(src, path.join(DIST_DIR, file));
		}
	}

	const result = sass.compile(SCSS_ENTRY, {
		loadPaths: [ashlarDir],
		style: 'compressed',
		sourceMap: false
	});

	fs.writeFileSync(CSS_OUT, result.css);
	syncPublicDir();
	console.log(`[meridian-operations] built in ${Date.now() - t0}ms -> ${path.relative(process.cwd(), CSS_OUT)} + ${path.relative(process.cwd(), PUBLIC_DIR)}/`);
}

function syncPublicDir() {
	fs.rmSync(PUBLIC_DIR, { recursive: true, force: true });
	fs.mkdirSync(path.join(PUBLIC_DIR, 'dist'), { recursive: true });

	for (const entry of STATIC_RUNTIME_ASSETS) {
		const src = path.join(__dirname, entry);
		if (fs.existsSync(src)) {
			fs.cpSync(src, path.join(PUBLIC_DIR, entry), { recursive: true });
		}
	}
	for (const file of PUBLIC_DIST_ASSETS) {
		const src = path.join(DIST_DIR, file);
		if (fs.existsSync(src)) {
			fs.copyFileSync(src, path.join(PUBLIC_DIR, 'dist', file));
		}
	}
}

build();
