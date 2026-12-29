/**
 * Meridian Operations — Pure Persistence, Isolation & ID Allocation Model
 *
 * Stateless domain helpers with zero DOM, Ashlar, or IndexedDB dependencies:
 * - Namespaced IndexedDB store IDs (`meridian_<entity>`) decoupled from coordinator names (`<entity>`)
 * - Numeric & nullable foreign-key payload normalization
 * - Deterministic entity defaults
 * - Monotonic ID high-water mark calculation across active records, audit logs, and persisted sequence map
 * - Meridian-scoped `ashlar-autosave:` key predicate
 */

import { computeStockState } from './catalog-model.js';

export const STORE_ID_PREFIX = 'meridian_';
export const SEQ_STORAGE_KEY = 'meridian:id-seq';

export const PREFIXES = Object.freeze({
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
});

export const ENTITIES = Object.freeze(Object.keys(PREFIXES));

const NUMERIC_FIELDS = {
	customers: ['credit_limit', 'orders_count', 'active_orders_count', 'total_ordered', 'total_paid', 'open_receivables'],
	product_categories: ['products_count'],
	products: ['sale_price', 'cost_price', 'stock_qty', 'min_stock_qty'],
	orders: ['items_count', 'subtotal', 'tax', 'total', 'paid_amount', 'refunded_amount', 'outstanding_amount'],
	order_items: ['quantity', 'unit_price', 'discount_pct', 'line_total'],
	payments: ['amount'],
	employees: ['projects_count', 'active_tasks_count', 'completed_tasks_count', 'overdue_tasks_count'],
	projects: ['budget', 'tasks_count', 'completed_tasks_count', 'overdue_tasks_count', 'progress']
};

const INTEGER_FIELDS = new Set([
	'orders_count', 'active_orders_count', 'products_count', 'stock_qty', 'min_stock_qty',
	'items_count', 'quantity', 'projects_count', 'active_tasks_count',
	'completed_tasks_count', 'overdue_tasks_count', 'tasks_count', 'progress'
]);

export function round2(n) {
	const v = Number(n);
	return Number.isFinite(v) ? Math.round((v + Number.EPSILON) * 100) / 100 : 0;
}

export function storeIdFor(entity) {
	return PREFIXES[entity] ? STORE_ID_PREFIX + entity : '';
}

export function entityFromStoreId(storeOrEntity) {
	if (!storeOrEntity || typeof storeOrEntity !== 'string') return null;
	if (PREFIXES[storeOrEntity]) return storeOrEntity;
	if (storeOrEntity.startsWith(STORE_ID_PREFIX)) {
		const stripped = storeOrEntity.slice(STORE_ID_PREFIX.length);
		return PREFIXES[stripped] ? stripped : null;
	}
	return null;
}

export function coercePayload(entity, raw) {
	if (!raw || typeof raw !== 'object') return raw;
	const out = { ...raw };
	for (const field of (NUMERIC_FIELDS[entity] || [])) {
		if (Object.prototype.hasOwnProperty.call(out, field) && out[field] !== '' && out[field] != null) {
			const n = Number(out[field]);
			if (Number.isFinite(n)) out[field] = INTEGER_FIELDS.has(field) ? Math.trunc(n) : round2(n);
		}
	}
	if (entity === 'employees') {
		for (const k of ['full_name', 'position', 'department', 'email', 'phone']) {
			if (typeof out[k] === 'string') out[k] = out[k].trim();
		}
		if (typeof out.manager_id === 'string') out.manager_id = out.manager_id.trim();
		if (out.manager_id === '') out.manager_id = null;
	}
	if (entity === 'tasks' && out.assignee_id === '') out.assignee_id = null;
	if (entity === 'products') {
		if (typeof out.name === 'string') out.name = out.name.trim();
		if (typeof out.sku === 'string') out.sku = out.sku.trim();
		if (typeof out.stock_qty === 'number' && typeof out.min_stock_qty === 'number' && out.stock_qty >= 0 && out.min_stock_qty >= 0) {
			out.stock_state = computeStockState(out.stock_qty, out.min_stock_qty);
		}
	}
	if (entity === 'product_categories') {
		if (typeof out.name === 'string') out.name = out.name.trim();
		if (typeof out.code === 'string') out.code = out.code.trim();
	}
	if (entity === 'orders') {
		if (typeof out.order_number === 'string') out.order_number = out.order_number.trim();
		if (typeof out.notes === 'string') out.notes = out.notes.trim();
	}
	if (entity === 'payments') {
		if (typeof out.payment_number === 'string') out.payment_number = out.payment_number.trim();
		if (typeof out.reference_number === 'string') out.reference_number = out.reference_number.trim();
		if (typeof out.notes === 'string') out.notes = out.notes.trim();
	}
	return out;
}

export function createDefaults(entity, canonicalId, todayIso = new Date().toISOString().slice(0, 10)) {
	const seq4 = (String(canonicalId || '').split('-')[1] || '0001').padStart(4, '0');
	if (entity === 'customers') return { status: 'Active', credit_limit: 0, registered_at: todayIso, notes: '', orders_count: 0, active_orders_count: 0, total_ordered: 0, total_paid: 0, open_receivables: 0 };
	if (entity === 'product_categories') return { description: '', products_count: 0 };
	if (entity === 'products') return { description: '', status: 'Active', sale_price: 0, cost_price: 0, stock_qty: 0, min_stock_qty: 0, stock_state: 'out_of_stock' };
	if (entity === 'orders') return { order_number: 'ORD-2026-' + seq4, created_at: todayIso, expected_delivery_at: todayIso, status: 'Draft', items_count: 0, subtotal: 0, tax: 0, total: 0, paid_amount: 0, refunded_amount: 0, outstanding_amount: 0, payment_status: 'Unpaid', notes: '' };
	if (entity === 'order_items') return { quantity: 1, unit_price: 0, discount_pct: 0, line_total: 0 };
	if (entity === 'payments') return { payment_number: 'PAY-2026-' + seq4, payment_date: todayIso, amount: 0, method: 'Bank Transfer', status: 'Completed', reference_number: '', notes: '' };
	if (entity === 'employees') return { phone: '', hire_date: todayIso, status: 'Active', manager_id: null, projects_count: 0, active_tasks_count: 0, completed_tasks_count: 0, overdue_tasks_count: 0, workload_level: 'Idle' };
	if (entity === 'projects') return { start_date: todayIso, due_date: todayIso, status: 'Planning', priority: 'Medium', budget: 0, tasks_count: 0, completed_tasks_count: 0, overdue_tasks_count: 0, progress: 0 };
	if (entity === 'tasks') return { assignee_id: null, status: 'Todo', priority: 'Medium', start_date: todayIso, due_date: todayIso, completed_at: null, is_overdue: false };
	return {};
}

export function extractSequenceNumber(entity, id) {
	const prefix = PREFIXES[entity];
	if (!prefix || id == null) return 0;
	const match = String(id).match(new RegExp('^' + prefix + '-(\\d+)$'));
	return match ? parseInt(match[1], 10) : 0;
}

export function computeEntityMaxSeq(entity, records = [], activityLogs = [], persistedMax = 0) {
	let max = Math.max(0, Math.trunc(Number(persistedMax) || 0));
	for (const rec of (records || [])) {
		if (rec && rec.id != null) {
			max = Math.max(max, extractSequenceNumber(entity, rec.id));
		}
	}
	for (const log of (activityLogs || [])) {
		if (log && log.entity_type === entity && log.entity_id != null) {
			max = Math.max(max, extractSequenceNumber(entity, log.entity_id));
		}
	}
	return max;
}

export function formatCanonicalId(entity, seq) {
	const prefix = PREFIXES[entity];
	if (!prefix) throw new Error('Unknown Meridian entity: ' + entity);
	return prefix + '-' + String(Math.max(1, Math.trunc(Number(seq) || 1))).padStart(3, '0');
}

export function isMeridianAutosaveKey(key) {
	if (typeof key !== 'string' || !key) return false;
	return key.startsWith('ashlar-autosave:') && key.includes(':meridian-');
}
