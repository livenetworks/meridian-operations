import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIME_TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.mjs': 'application/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.txt': 'text/plain; charset=utf-8',
	'.woff2': 'font/woff2'
};

const BLOCKED_PREFIXES = ['/node_modules', '/scss', '/plans', '/tests', '/scripts', '/.git'];

export function createAppServer(rootDir = __dirname) {
	const resolvedRoot = path.resolve(rootDir);
	const indexPath = path.join(resolvedRoot, 'index.html');

	return http.createServer((req, res) => {
		const method = (req.method || 'GET').toUpperCase();
		if (method !== 'GET' && method !== 'HEAD') {
			res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
			res.end('Method not allowed');
			return;
		}

		let urlPath = '/';
		try {
			urlPath = new URL(req.url || '/', 'http://localhost').pathname;
		} catch {
			res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
			res.end('Bad request');
			return;
		}

		if (urlPath.includes('..') || BLOCKED_PREFIXES.some((p) => urlPath === p || urlPath.startsWith(p + '/'))) {
			res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
			res.end('Not found');
			return;
		}

		const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
		const candidate = path.resolve(resolvedRoot, rel);
		if (candidate !== resolvedRoot && !candidate.startsWith(resolvedRoot + path.sep)) {
			res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
			res.end('Forbidden');
			return;
		}

		if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
			const ext = path.extname(candidate).toLowerCase();
			res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
			if (method === 'HEAD') { res.end(); return; }
			fs.createReadStream(candidate).pipe(res);
			return;
		}

		const lastSeg = urlPath.split('/').pop() || '';
		if (/\.[a-z0-9]{1,8}$/i.test(lastSeg)) {
			res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
			res.end('Not found');
			return;
		}

		res.writeHead(200, { 'Content-Type': MIME_TYPES['.html'] });
		if (method === 'HEAD') { res.end(); return; }
		fs.createReadStream(indexPath).pipe(res);
	});
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
	const port = Number(process.env.PORT) || 3000;
	const host = process.env.HOST || '127.0.0.1';
	const server = createAppServer();
	server.listen(port, host, () => {
		console.log(`[meridian-operations] serving on http://${host}:${port}/`);
	});
}
