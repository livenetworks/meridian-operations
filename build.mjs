import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sass from 'sass-embedded';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, 'dist');
const SCSS_ENTRY = path.join(__dirname, 'scss', 'main.scss');
const CSS_OUT = path.join(DIST_DIR, 'app.css');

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
	console.log(`[meridian-operations] built in ${Date.now() - t0}ms -> ${path.relative(process.cwd(), CSS_OUT)}`);
}

build();
