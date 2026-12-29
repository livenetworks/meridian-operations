/**
 * Meridian Operations — Audit Trail & Activity Logger Coordinator (`data-meridian-activity-logger`)
 * §9.5: 1) Logs authored business field changes across the 9 domain stores into `activity_logs`.
 * 2) `data-store` does not emit cross-entity audit entries declaratively.
 * 3) Listens on `this.dom` for `request-delete` (capture) and `ashlar-data-store:created|updated|deleted|mutation-error`.
 * 4) Dispatches `ashlar-data-coordinator:request-create` to `activity_logs`.
 * 5) Compares only `BUSINESS_FIELDS` so rollup updates are ignored. Zero `document.*`, zero UI text in JS.
 */
import { storeIdFor, entityFromStoreId } from '../models/persistence-model.js';
import { message } from '../models/messages.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, dispatch } = window.Ashlar;
	const DOM_SELECTOR = 'data-meridian-activity-logger';
	const DOM_ATTRIBUTE = 'meridianActivityLogger';

	const BUSINESS_FIELDS = {
		customers: ['company_name', 'contact_person', 'email', 'phone', 'address', 'city', 'country', 'tax_id', 'status', 'credit_limit', 'registered_at', 'notes'],
		product_categories: ['name', 'code', 'description'],
		products: ['name', 'sku', 'category_id', 'description', 'sale_price', 'cost_price', 'stock_qty', 'min_stock_qty', 'status'],
		orders: ['order_number', 'customer_id', 'created_at', 'expected_delivery_at', 'status', 'notes'],
		order_items: ['order_id', 'product_id', 'quantity', 'unit_price', 'discount_pct'],
		payments: ['payment_number', 'customer_id', 'order_id', 'payment_date', 'amount', 'method', 'status', 'reference_number', 'notes'],
		employees: ['full_name', 'position', 'department', 'email', 'phone', 'hire_date', 'status', 'manager_id'],
		projects: ['name', 'description', 'customer_id', 'manager_id', 'start_date', 'due_date', 'status', 'priority', 'budget'],
		tasks: ['project_id', 'title', 'description', 'assignee_id', 'status', 'priority', 'start_date', 'due_date', 'completed_at']
	};
	const ROUTES = {
		customers: '/customers/',
		product_categories: '/products#products-tabs:categories',
		products: '/products/',
		orders: '/orders/',
		payments: '/payments/',
		employees: '/employees/',
		projects: '/projects/'
	};
	const ATTRIBUTES = {
		'data-meridian-activity-logger': {
			type: 'marker',
			description: 'Records domain CRUD mutations into the activity_logs store when business fields change'
		}
	};
	const ATTR_SPEC = attrSpec(ATTRIBUTES);

	const recordLabel = (rec, fallbackId) => rec
		? (rec.company_name || rec.order_number || rec.payment_number || rec.full_name || rec.name || rec.title || rec.sku || rec.id || String(fallbackId || ''))
		: String(fallbackId || '');

	const entityUrl = (entity, rec, id) => {
		if (entity === 'order_items' && rec?.order_id) return '/orders/' + rec.order_id;
		if (entity === 'tasks' && rec?.project_id) return '/projects/' + rec.project_id;
		if (entity === 'product_categories') return ROUTES.product_categories;
		return ROUTES[entity] ? ROUTES[entity] + id : '/';
	};

	function MeridianActivityLogger(dom) {
		this.dom = dom;
		defineAttrs(this, dom, ATTR_SPEC);
		this._ac = new AbortController();
		this._deletedLabels = new Map();
		this._inflight = [];

		const on = (name, fn, capture = false) => dom.addEventListener(name, (e) => {
			if (this._alive() && e.target?.closest?.('[' + DOM_SELECTOR + ']') === dom) fn(e);
		}, { signal: this._ac.signal, capture });

		on('ashlar-data-coordinator:request-delete', (e) => this._captureBeforeDelete(e), true);
		on('ashlar-data-store:created', (e) => this._onCreated(e));
		on('ashlar-data-store:updated', (e) => this._onUpdated(e));
		on('ashlar-data-store:deleted', (e) => this._onDeleted(e));
		on('ashlar-data-store:mutation-error', (e) => {
			if (entityFromStoreId(e.detail?.store) === 'activity_logs') this._ack();
		});
	}

	Object.defineProperty(MeridianActivityLogger.prototype, 'settled', {
		get: async function () {
			while (this._inflight.length) await Promise.all(this._inflight.slice());
			const actStore = this.dom.querySelector('#' + storeIdFor('activity_logs'))?.ashlarDataStore;
			if (actStore?.settled) await actStore.settled;
		}
	});

	MeridianActivityLogger.prototype._alive = function () {
		return !this._ac.signal.aborted && (!this.dom[DOM_ATTRIBUTE] || this.dom[DOM_ATTRIBUTE] === this);
	};

	MeridianActivityLogger.prototype._isResetting = function () {
		return Boolean(this.dom.closest('[data-meridian-demo-reset-busy]'));
	};

	MeridianActivityLogger.prototype._captureBeforeDelete = function (e) {
		const entity = e.target.closest('[data-ashlar-data-coordinator]')?.getAttribute('data-ashlar-data-coordinator');
		const id = e.detail?.id;
		if (!entity || !BUSINESS_FIELDS[entity] || !id) return;
		const store = this.dom.querySelector('[data-ashlar-data-store]#' + storeIdFor(entity))?.ashlarDataStore;
		store?.getById(id).then((rec) => {
			if (this._alive() && rec) this._deletedLabels.set(entity + ':' + id, rec);
		}).catch(() => {});
	};

	MeridianActivityLogger.prototype._append = function (entity, action, rec, id) {
		if (this._isResetting() || !BUSINESS_FIELDS[entity]) return;
		const actCoord = this.dom.querySelector('[data-ashlar-data-coordinator="activity_logs"]');
		if (!actCoord) return;
		let resolve;
		const p = new Promise((r) => { resolve = r; });
		p._resolve = resolve;
		this._inflight.push(p);
		dispatch(actCoord, 'ashlar-data-coordinator:request-create', {
			data: {
				entity_type: entity,
				entity_id: id,
				entity_url: entityUrl(entity, rec, id),
				action,
				summary: message(this.dom, 'activity-' + action, { entity, id, label: recordLabel(rec, id) }),
				actor_employee_id: 'emp-001',
				created_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
			}
		});
	};

	MeridianActivityLogger.prototype._ack = function () {
		if (this._inflight.length) this._inflight.shift()._resolve();
	};

	MeridianActivityLogger.prototype._onCreated = function ({ detail: d = {} }) {
		const entity = entityFromStoreId(d.store);
		const rec = d.record;
		if (!entity || !rec) return;
		if (entity === 'activity_logs') { if (!String(rec.id).startsWith('_temp_')) this._ack(); return; }
		if (!String(rec.id).startsWith('_temp_')) this._append(entity, 'created', rec, rec.id);
	};

	MeridianActivityLogger.prototype._onUpdated = function ({ detail: d = {} }) {
		const entity = entityFromStoreId(d.store);
		const rec = d.record;
		const prev = d.previous || {};
		if (!entity || !rec) return;
		if (entity === 'activity_logs') return this._ack();
		const fields = BUSINESS_FIELDS[entity];
		if (!fields || String(rec.id).startsWith('_temp_')) return;
		if (prev.id && String(prev.id).startsWith('_temp_')) return this._append(entity, 'created', rec, rec.id);
		if (fields.some((name) => rec[name] !== prev[name])) this._append(entity, 'updated', rec, rec.id);
	};

	MeridianActivityLogger.prototype._onDeleted = function ({ detail: d = {} }) {
		if (this._isResetting()) return;
		const entity = entityFromStoreId(d.store);
		if (!entity || !BUSINESS_FIELDS[entity] || d.missing) return;
		for (const id of (d.ids || (d.id != null ? [d.id] : []))) {
			const key = entity + ':' + id;
			const snapshot = this._deletedLabels.get(key) || null;
			this._deletedLabels.delete(key);
			this._append(entity, 'deleted', snapshot, id);
		}
	};

	MeridianActivityLogger.prototype.destroy = function () {
		if (this._ac.signal.aborted) return;
		this._ac.abort();
		this._deletedLabels.clear();
		while (this._inflight.length) this._inflight.shift()._resolve();
		delete this.dom[DOM_ATTRIBUTE];
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianActivityLogger, 'meridian-activity-logger', { attributes: ATTRIBUTES });
})();
