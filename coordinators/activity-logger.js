/**
 * Meridian Operations — Audit Trail & Activity Logger Coordinator (`data-meridian-activity-logger`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Problem it solves: Tracks changes to authored business fields across the 9 domain stores and
 *    automatically records audit trail entries in `activity_logs` using templates from a local HTML dictionary.
 * 2. Why declarative HTML is not enough: `data-store` is orthogonal to other stores and does not
 *    generate cross-entity audit logs on its own.
 * 3. Events listened to (on `this.dom`): `ashlar-data-store:created`, `ashlar-data-store:updated`,
 *    `ashlar-data-store:deleted`, `ashlar-data-coordinator:request-delete` (to snapshot the label before deletion).
 * 4. Commands and events dispatched (CQS): `ashlar-data-coordinator:request-create` to
 *    `[data-ashlar-data-coordinator="activity_logs"]`.
 * 5. Strict boundaries: Compares only authored business fields (`BUSINESS_FIELDS`), so rollup
 *    updates from other coordinators are naturally ignored without shared state.
 *    Zero `document.*` calls, zero hardcoded UI text in JS.
 */
import { storeIdFor, entityFromStoreId } from '../models/persistence-model.js';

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

	function recordLabel(rec, fallbackId) {
		if (!rec) return String(fallbackId || '');
		return rec.company_name || rec.order_number || rec.payment_number || rec.full_name || rec.name || rec.title || rec.sku || rec.id || String(fallbackId || '');
	}

	function entityUrl(entity, rec, id) {
		if (entity === 'order_items' && rec && rec.order_id) return '/orders/' + rec.order_id;
		if (entity === 'tasks' && rec && rec.project_id) return '/projects/' + rec.project_id;
		if (entity === 'product_categories') return ROUTES.product_categories;
		return ROUTES[entity] ? ROUTES[entity] + id : '/';
	}

	function MeridianActivityLogger(dom) {
		this.dom = dom;
		defineAttrs(this, dom, ATTR_SPEC);

		this._destroyed = false;
		this._listeners = [];
		this._deletedLabels = new Map();
		this._inflight = [];

		this._on('ashlar-data-coordinator:request-delete', (e) => this._captureBeforeDelete(e), true);
		this._on('ashlar-data-store:created', (e) => this._onCreated(e));
		this._on('ashlar-data-store:updated', (e) => this._onUpdated(e));
		this._on('ashlar-data-store:deleted', (e) => this._onDeleted(e));
		this._on('ashlar-data-store:mutation-error', (e) => {
			if (entityFromStoreId(e.detail && e.detail.store) === 'activity_logs') this._ack();
		});
	}

	Object.defineProperty(MeridianActivityLogger.prototype, 'settled', {
		get: function () {
			return this._waitSettled();
		}
	});

	MeridianActivityLogger.prototype._alive = function () {
		return !this._destroyed && (!this.dom[DOM_ATTRIBUTE] || this.dom[DOM_ATTRIBUTE] === this);
	};

	MeridianActivityLogger.prototype._isResetting = function () {
		return Boolean(this.dom.closest('[data-meridian-demo-reset-busy]'));
	};

	MeridianActivityLogger.prototype._on = function (name, handler, useCapture) {
		const cap = Boolean(useCapture);
		const listener = (e) => {
			if (!this._alive()) return;
			if (e.target && typeof e.target.closest === 'function' && e.target.closest('[' + DOM_SELECTOR + ']') === this.dom) {
				handler(e);
			}
		};
		this.dom.addEventListener(name, listener, cap);
		this._listeners.push([name, listener, cap]);
	};

	MeridianActivityLogger.prototype._dict = function (key, tokens) {
		const item = this.dom.querySelector('[data-meridian-activity-dict="' + key + '"]');
		if (!item) return '';
		let text = (item.textContent || '').trim();
		for (const [k, v] of Object.entries(tokens || {})) {
			text = text.split('{' + k + '}').join(v == null ? '' : String(v));
		}
		return text;
	};

	MeridianActivityLogger.prototype._captureBeforeDelete = function (e) {
		const coordEl = e.target.closest('[data-ashlar-data-coordinator]');
		const entity = coordEl && coordEl.getAttribute('data-ashlar-data-coordinator');
		const id = e && e.detail && e.detail.id;
		if (!entity || !BUSINESS_FIELDS[entity] || !id) return;

		const store = this.dom.querySelector('[data-ashlar-data-store]#' + storeIdFor(entity))?.ashlarDataStore;
		if (store) {
			store.getById(id).then((rec) => {
				if (this._alive() && rec) this._deletedLabels.set(entity + ':' + id, rec);
			}).catch(() => {});
		}
	};

	MeridianActivityLogger.prototype._append = function (entity, action, rec, id) {
		if (this._isResetting() || !BUSINESS_FIELDS[entity]) return;
		const actCoord = this.dom.querySelector('[data-ashlar-data-coordinator="activity_logs"]');
		if (!actCoord) return;

		let resolveFn;
		const p = new Promise((r) => { resolveFn = r; });
		p._resolve = resolveFn;
		this._inflight.push(p);

		const summary = this._dict(action, {
			entity,
			id,
			label: recordLabel(rec, id)
		});

		dispatch(actCoord, 'ashlar-data-coordinator:request-create', {
			data: {
				entity_type: entity,
				entity_id: id,
				entity_url: entityUrl(entity, rec, id),
				action,
				summary,
				actor_employee_id: 'emp-001',
				created_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
			}
		});
	};

	MeridianActivityLogger.prototype._ack = function () {
		if (this._inflight.length) this._inflight.shift()._resolve();
	};

	MeridianActivityLogger.prototype._onCreated = function (e) {
		const d = (e && e.detail) || {};
		const entity = entityFromStoreId(d.store);
		const rec = d.record;
		if (!entity || !rec) return;
		if (entity === 'activity_logs') {
			if (!String(rec.id).startsWith('_temp_')) this._ack();
			return;
		}
		if (String(rec.id).startsWith('_temp_')) return;
		this._append(entity, 'created', rec, rec.id);
	};

	MeridianActivityLogger.prototype._onUpdated = function (e) {
		const d = (e && e.detail) || {};
		const entity = entityFromStoreId(d.store);
		const rec = d.record;
		const prev = d.previous || {};
		if (!entity || !rec) return;

		if (entity === 'activity_logs') {
			this._ack();
			return;
		}

		const fields = BUSINESS_FIELDS[entity];
		if (!fields || String(rec.id).startsWith('_temp_')) return;

		if (prev.id && String(prev.id).startsWith('_temp_')) {
			this._append(entity, 'created', rec, rec.id);
			return;
		}

		const changed = fields.some((name) => rec[name] !== prev[name]);
		if (changed) {
			this._append(entity, 'updated', rec, rec.id);
		}
	};

	MeridianActivityLogger.prototype._onDeleted = function (e) {
		if (this._isResetting()) return;
		const d = (e && e.detail) || {};
		const entity = entityFromStoreId(d.store);
		if (!entity || !BUSINESS_FIELDS[entity] || d.missing) return;

		const ids = d.ids || (d.id != null ? [d.id] : []);
		for (const id of ids) {
			const key = entity + ':' + id;
			const snapshot = this._deletedLabels.get(key) || null;
			this._deletedLabels.delete(key);
			this._append(entity, 'deleted', snapshot, id);
		}
	};

	MeridianActivityLogger.prototype._waitSettled = async function () {
		while (this._inflight.length) await Promise.all(this._inflight.slice());
		const actStore = this.dom.querySelector('#' + storeIdFor('activity_logs'))?.ashlarDataStore;
		if (actStore && actStore.settled) await actStore.settled;
	};

	MeridianActivityLogger.prototype.destroy = function () {
		if (this._destroyed) return;
		this._destroyed = true;
		for (const [name, listener, cap] of this._listeners) {
			this.dom.removeEventListener(name, listener, cap);
		}
		this._listeners = [];
		this._deletedLabels.clear();
		while (this._inflight.length) this._inflight.shift()._resolve();
		delete this.dom[DOM_ATTRIBUTE];
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianActivityLogger, 'meridian-activity-logger', {
		attributes: ATTRIBUTES
	});
})();
