/**
 * Meridian Operations — Pure Shared Model Helpers
 * Stateless primitives shared across domain models. Zero DOM, Ashlar, or IndexedDB dependencies.
 */
export const isTempId = (id) => String(id || '').startsWith('_temp_');
export const todayIso = () => new Date().toISOString().slice(0, 10);

export const round2 = (n) => {
	const v = Number(n);
	return Number.isFinite(v) ? Math.round((v + Number.EPSILON) * 100) / 100 : 0;
};
export const int0 = (v) => Math.max(0, Math.trunc(Number(v) || 0));
export const pct = (part, total) => (total > 0 ? Math.round((part / total) * 100) : 0);
export const sumBy = (list, fn) => round2((list || []).reduce((s, x) => s + (Number(fn(x)) || 0), 0));
export const sumInt = (list, fn) => (list || []).reduce((s, x) => s + int0(fn(x)), 0);

export const isBlank = (v) => v === '' || v == null || (typeof v === 'string' && !v.trim());

export const barTone = (tone) => (tone === 'success' || tone === 'warning' || tone === 'error' ? tone : '');

export const liveRecords = (list) => (list || []).filter((r) => r && r.id != null && !isTempId(r.id));

export const liveIdSet = (list) => new Set(liveRecords(list).map((r) => String(r.id)));

export const hasChanged = (rec, patch) => Object.keys(patch).some((k) => rec[k] !== patch[k]);

export function groupBy(list, keyFn) {
	const map = new Map();
	for (const item of list || []) {
		const key = keyFn(item), arr = map.get(key);
		if (arr) arr.push(item); else map.set(key, [item]);
	}
	return map;
}

export const ENTITY_ROUTES = Object.freeze({
	customers: '/customers/',
	product_categories: '/products#products-tabs:categories',
	products: '/products/',
	orders: '/orders/',
	payments: '/payments/',
	employees: '/employees/',
	projects: '/projects/'
});

export const entityRouteUrl = (entity, rec, id = rec?.id) => (
	(entity === 'order_items' && rec?.order_id) ? '/orders/' + rec.order_id
		: (entity === 'tasks' && rec?.project_id) ? '/projects/' + rec.project_id
			: entity === 'product_categories' ? ENTITY_ROUTES.product_categories
				: (ENTITY_ROUTES[entity] && id ? ENTITY_ROUTES[entity] + id : '/')
);
