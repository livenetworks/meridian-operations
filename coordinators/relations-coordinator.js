/**
 * Meridian Operations — Relational Presenters Coordinator (`data-meridian-relations`)
 * §9.5: 1) Attaches virtual cross-store presenters (`setPresenters`), cascades refreshes, enforces
 * relational delete, employee hierarchy, and project/task date guards, and stamps task `completed_at`.
 * 2) `data-store` runs `decorateRecords` per store only.
 * 3) Listens on `this.dom` for store ready/loaded/synced/mutations, data ready, demo reset, and capture guards.
 * 4) Emits presenter `ashlar-data-store:synced`, `*-delete-rejected`, `meridian-employees:hierarchy-rejected`,
 * and `meridian-{projects,tasks}:date-rejected`; exposes read-only `records(entity)` and `isLoaded(entity)`.
 * 5) Zero IDB writes, zero `document.*`, zero UI text; `_guardDeliveryWrite` rejects unhydrated/invalid writes and stamps `tasks.completed_at` in place.
 */
import { isTempId, todayIso, storeIdFor, entityFromStoreId } from '../models/persistence-model.js';
import { message } from '../models/messages.js';
import { computeStockState, computeProductMargin } from '../models/catalog-model.js';
import {
	EMP_TONE, WORKLOAD_TONE, WORKLOAD_BAR_TONE,
	validateEmployeeHierarchy, isProjectOverdue, computeProjectProgressTone,
	computeProjectDelayRisk, validateDateRange, resolveTaskCompletedAt
} from '../models/delivery-model.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, createBatcher, dispatch } = window.Ashlar;
	const DOM_SELECTOR = 'data-meridian-relations';
	const DOM_ATTRIBUTE = 'meridianRelations';
	const LOOKUP_STORES = ['customers', 'product_categories', 'products', 'orders', 'order_items', 'payments', 'employees', 'projects', 'tasks'];
	const DEPENDENTS = {
		customers: ['orders', 'order_items', 'payments', 'projects'],
		product_categories: ['products'],
		products: ['order_items'],
		orders: ['order_items', 'payments'],
		employees: ['employees', 'projects', 'tasks', 'activity_logs'],
		projects: ['tasks'],
		tasks: ['projects']
	};
	const DELETE_GUARDS = {
		customers: { deps: [['orders', 'customer_id'], ['projects', 'customer_id']], event: 'meridian-customers:delete-rejected' },
		product_categories: { deps: [['products', 'category_id']], event: 'meridian-product-categories:delete-rejected' },
		products: { deps: [['order_items', 'product_id']], event: 'meridian-products:delete-rejected' },
		orders: { deps: [['payments', 'order_id']], event: 'meridian-orders:delete-rejected' },
		employees: { deps: [['projects', 'manager_id'], ['tasks', 'assignee_id'], ['employees', 'manager_id']], event: 'meridian-employees:delete-rejected' },
		projects: { deps: [['tasks', 'project_id']], event: 'meridian-projects:delete-rejected' }
	};
	const CUSTOMER_TONE = { Active: 'success', Inactive: 'neutral', Suspended: 'warning' };
	const PRODUCT_TONE = { Active: 'success', Inactive: 'neutral', Discontinued: 'error' };
	const STOCK_TONE = { in_stock: 'success', low_stock: 'warning', out_of_stock: 'error' };
	const ORDER_TONE = { Draft: 'neutral', Pending: 'warning', Approved: 'info', Processing: 'info', Completed: 'success', Cancelled: 'error' };
	const PAY_STATUS_TONE = { Paid: 'success', Partial: 'warning', Unpaid: 'error' };
	const PAYMENT_TONE = { Completed: 'success', Pending: 'warning', Failed: 'error', Refunded: 'neutral' };
	const PROJECT_TONE = { Active: 'info', Planning: 'neutral', 'On Hold': 'warning', Completed: 'success', Cancelled: 'error' };
	const TASK_TONE = { Completed: 'success', 'In Progress': 'info', Review: 'warning', Todo: 'neutral' };
	const PRIORITY_TONE = { Critical: 'error', High: 'warning', Medium: 'info', Low: 'neutral' };
	const ATTRIBUTES = { 'data-meridian-relations': { type: 'marker', description: 'Attaches cross-store computed presenters and cascades presenter refreshes' } };
	const ATTR_SPEC = attrSpec(ATTRIBUTES);

	const encoded = (value) => (value ? window.Ashlar.ashlarObfuscator.obfuscate(value, { codec: 'base64' }) : '');
	const contactPresenters = () => ({
		email_encoded: (r) => encoded(r.email), email_href: (r) => (r.email ? encoded('mailto:' + r.email) : ''),
		phone_encoded: (r) => encoded(r.phone), phone_href: (r) => (r.phone ? encoded('tel:' + r.phone) : '')
	});

	function MeridianRelations(dom) {
		this.dom = dom; defineAttrs(this, dom, ATTR_SPEC);
		this._ac = new AbortController(); this._attached = new Set(); this._dirtyDependents = new Set();
		this._hydrating = Promise.resolve(); this._loaded = new Set(); this._index = Object.create(null);
		for (const name of LOOKUP_STORES) this._index[name] = new Map();
		this._flushRefresh = createBatcher(() => this._emitPresenterRefresh());

		const on = (name, fn, capture = false) => dom.addEventListener(name, (e) => {
			if (this._alive() && e.target?.closest?.('[' + DOM_SELECTOR + ']') === dom) fn(e);
		}, { signal: this._ac.signal, capture });

		on('ashlar-data-coordinator:request-create', (e) => this._guardEmployeeHierarchy(e, ''), true);
		on('ashlar-data-coordinator:request-update', (e) => this._guardEmployeeHierarchy(e, e.detail?.id || ''), true);
		on('ashlar-data-coordinator:request-create', (e) => this._guardDeliveryWrite(e, ''), true);
		on('ashlar-data-coordinator:request-update', (e) => this._guardDeliveryWrite(e, e.detail?.id || ''), true);
		for (const src of ['ashlar-data-coordinator', 'ashlar-data-store']) {
			on(src + ':request-delete', (e) => this._guardRelationalDelete(e, [e.detail?.id]), true);
			on(src + ':request-bulk-delete', (e) => this._guardRelationalDelete(e, e.detail?.ids), true);
		}
		on('ashlar-data-store:ready', (e) => { const ent = entityFromStoreId(e.detail?.store); if (ent) this._attach(ent); }, true);
		on('ashlar-data-store:ready', (e) => this._onReadyBubble(e));
		on('ashlar-data-store:loaded', (e) => this._onReadyBubble(e));
		on('ashlar-data-store:synced', (e) => this._onSynced(e));
		for (const kind of ['created', 'updated', 'deleted']) on('ashlar-data-store:' + kind, (e) => this._onMutated(e, kind));
		on('meridian-data:ready', () => this._hydrateAllAndRefresh());
		on('meridian-demo-reset:completed', () => this._hydrateAllAndRefresh());
		this._attachAvailable();
	}

	Object.defineProperty(MeridianRelations.prototype, 'settled', { get: function () { return this._hydrating; } });
	MeridianRelations.prototype._alive = function () { return !this._ac.signal.aborted && (!this.dom[DOM_ATTRIBUTE] || this.dom[DOM_ATTRIBUTE] === this); };
	MeridianRelations.prototype._store = function (entity) { return this.dom.querySelector('[data-ashlar-data-store]#' + storeIdFor(entity))?.ashlarDataStore || null; };
	MeridianRelations.prototype.records = function (entity) { return this._index[entity] ? Array.from(this._index[entity].values()) : []; };
	MeridianRelations.prototype.isLoaded = function (entity) { return this._loaded.has(entity); };

	// Delete commands are non-cancelable; stop rejected batches in capture before optimistic writes.
	MeridianRelations.prototype._guardRelationalDelete = function (event, ids) {
		const coordinator = event.target.closest('[data-ashlar-data-coordinator]');
		const rule = DELETE_GUARDS[coordinator?.getAttribute('data-ashlar-data-coordinator')];
		if (!rule || !Array.isArray(ids) || !ids.length) return;
		const resetting = Boolean(this.dom.closest('[data-meridian-demo-reset-busy]'));
		if (resetting && event.type === 'ashlar-data-store:request-bulk-delete') return;
		const targets = new Set(ids);
		const ready = !resetting && rule.deps.every(([dep]) => this._loaded.has(dep));
		const linked = rule.deps.some(([dep, fk]) => Array.from(this._index[dep].values()).some((r) => targets.has(r[fk])));
		if (ready && !linked) return;
		event.stopImmediatePropagation();
		dispatch(coordinator, rule.event, { ids, reason: ready ? 'linked' : 'error' });
	};

	MeridianRelations.prototype._guardEmployeeHierarchy = function (event, id) {
		const coordinator = event.target.closest('[data-ashlar-data-coordinator]');
		const data = event.detail?.data;
		if (coordinator?.getAttribute('data-ashlar-data-coordinator') !== 'employees' || !data || typeof data !== 'object' || !Object.hasOwn(data, 'manager_id')) return;
		const mgrId = data.manager_id == null ? '' : String(data.manager_id).trim();
		if (!mgrId || this.dom.closest('[data-meridian-demo-reset-busy]')) return;
		const check = this._loaded.has('employees') ? validateEmployeeHierarchy(this.records('employees'), id, mgrId) : { ok: false, error: 'error' };
		if (check.ok) return;
		event.stopImmediatePropagation();
		dispatch(coordinator, 'meridian-employees:hierarchy-rejected', { id: String(id || ''), manager_id: mgrId, reason: check.error });
	};

	MeridianRelations.prototype._guardDeliveryWrite = function (event, id) {
		const coordinator = event.target.closest?.('[data-ashlar-data-coordinator]');
		const entity = coordinator?.getAttribute('data-ashlar-data-coordinator');
		const data = event.detail?.data;
		if ((entity !== 'projects' && entity !== 'tasks') || !data || typeof data !== 'object' || this.dom.closest('[data-meridian-demo-reset-busy]')) return;
		const touchesDates = Object.hasOwn(data, 'start_date') || Object.hasOwn(data, 'due_date');
		const needsPrevForDates = Boolean(id) && touchesDates && !(Object.hasOwn(data, 'start_date') && Object.hasOwn(data, 'due_date'));
		const needsPrevForStatus = entity === 'tasks' && Boolean(id) && Object.hasOwn(data, 'status') && data.status === 'Completed';
		if ((needsPrevForDates || needsPrevForStatus) && !this._loaded.has(entity)) {
			event.stopImmediatePropagation();
			return dispatch(coordinator, 'meridian-' + entity + ':date-rejected', { id: String(id || ''), reason: 'error' });
		}
		const prev = id ? this._index[entity].get(id) : null;
		if (touchesDates) {
			const start_date = Object.hasOwn(data, 'start_date') ? data.start_date : (prev?.start_date || '');
			const due_date = Object.hasOwn(data, 'due_date') ? data.due_date : (prev?.due_date || '');
			const check = validateDateRange(start_date, due_date);
			if (!check.ok) {
				event.stopImmediatePropagation();
				return dispatch(coordinator, 'meridian-' + entity + ':date-rejected', { id: String(id || ''), start_date, due_date, reason: check.error });
			}
		}
		if (entity === 'tasks' && Object.hasOwn(data, 'status')) {
			data.completed_at = resolveTaskCompletedAt(data.status, data.status === 'Completed' ? (prev?.completed_at || data.completed_at || null) : null, todayIso());
		}
	};

	MeridianRelations.prototype._presentersFor = function (entity) {
		const idx = this._index, dom = this.dom;
		const cus = (id) => idx.customers.get(id), ord = (id) => idx.orders.get(id);
		const emp = (id) => idx.employees.get(id), prd = (id) => idx.products.get(id);
		const stateOf = (r) => r.stock_state || computeStockState(r.stock_qty, r.min_stock_qty);
		const hasMgr = (r) => Boolean(r.manager_id && emp(r.manager_id));
		const customerPresenters = () => ({
			customer_name: (r) => cus(r.customer_id)?.company_name || '',
			customer_status: (r) => cus(r.customer_id)?.status || '',
			customer_status_tone: (r) => CUSTOMER_TONE[cus(r.customer_id)?.status] || 'neutral'
		});
		const managerPresenters = () => ({
			manager_name: (r) => (r.manager_id ? (emp(r.manager_id)?.full_name || '') : ''),
			manager_position: (r) => (r.manager_id ? (emp(r.manager_id)?.position || '') : '')
		});

		const map = {
			customers: () => ({ ...contactPresenters(), status_tone: (r) => CUSTOMER_TONE[r.status] || 'neutral' }),
			products: () => ({
				category_name: (r) => idx.product_categories.get(r.category_id)?.name || '',
				category_code: (r) => idx.product_categories.get(r.category_id)?.code || '',
				status_tone: (r) => PRODUCT_TONE[r.status] || 'neutral',
				stock_tone: (r) => STOCK_TONE[stateOf(r)] || 'neutral',
				stock_label: (r) => message(dom, 'stock-' + stateOf(r)),
				unit_margin: (r) => computeProductMargin(r.sale_price, r.cost_price).unit_margin,
				margin_pct: (r) => computeProductMargin(r.sale_price, r.cost_price).margin_pct
			}),
			orders: () => ({
				...customerPresenters(),
				status_tone: (r) => ORDER_TONE[r.status] || 'neutral',
				payment_status_tone: (r) => PAY_STATUS_TONE[r.payment_status] || 'neutral',
				can_approve: (r) => r.status === 'Draft' || r.status === 'Pending',
				can_process: (r) => r.status === 'Approved',
				can_complete: (r) => r.status === 'Approved' || r.status === 'Processing',
				can_cancel: (r) => r.status !== 'Cancelled' && r.status !== 'Completed',
				can_record_payment: (r) => r.status !== 'Cancelled' && Number(r.outstanding_amount) > 0,
				payment_option_label: (r) => `${r.order_number} — ${cus(r.customer_id)?.company_name || r.customer_id || ''} (${r.status}, ${Number(r.outstanding_amount || 0).toFixed(2)})`
			}),
			order_items: () => ({
				order_number: (r) => ord(r.order_id)?.order_number || '',
				order_status: (r) => ord(r.order_id)?.status || '',
				order_status_tone: (r) => ORDER_TONE[ord(r.order_id)?.status] || 'neutral',
				order_created_at: (r) => ord(r.order_id)?.created_at || '',
				order_customer_id: (r) => ord(r.order_id)?.customer_id || '',
				order_customer_name: (r) => cus(ord(r.order_id)?.customer_id)?.company_name || '',
				product_name: (r) => prd(r.product_id)?.name || '',
				product_sku: (r) => prd(r.product_id)?.sku || '',
				product_status: (r) => prd(r.product_id)?.status || '',
				product_status_tone: (r) => PRODUCT_TONE[prd(r.product_id)?.status] || 'neutral'
			}),
			payments: () => ({
				...customerPresenters(),
				order_number: (r) => ord(r.order_id)?.order_number || '',
				order_status: (r) => ord(r.order_id)?.status || '',
				order_status_tone: (r) => ORDER_TONE[ord(r.order_id)?.status] || 'neutral',
				order_payment_status: (r) => ord(r.order_id)?.payment_status || '',
				order_payment_status_tone: (r) => PAY_STATUS_TONE[ord(r.order_id)?.payment_status] || 'neutral',
				order_total: (r) => ord(r.order_id)?.total ?? 0,
				order_paid_amount: (r) => ord(r.order_id)?.paid_amount ?? 0,
				order_outstanding_amount: (r) => ord(r.order_id)?.outstanding_amount ?? 0,
				order_refunded_amount: (r) => ord(r.order_id)?.refunded_amount ?? 0,
				status_tone: (r) => PAYMENT_TONE[r.status] || 'neutral',
				can_mark_completed: (r) => r.status !== 'Completed' && ord(r.order_id)?.status !== 'Cancelled',
				can_mark_refunded: (r) => r.status === 'Completed'
			}),
			employees: () => ({
				...contactPresenters(), ...managerPresenters(),
				has_manager: hasMgr, is_top_level: (r) => !hasMgr(r),
				manager_option_label: (r) => (r.position ? `${r.full_name} — ${r.position}` : (r.full_name || '')),
				status_tone: (r) => EMP_TONE[r.status] || 'neutral',
				workload_tone: (r) => WORKLOAD_TONE[r.workload_level] || 'neutral',
				workload_bar_tone: (r) => WORKLOAD_BAR_TONE[r.workload_level] || ''
			}),
			projects: () => {
				const today = todayIso();
				return {
					...customerPresenters(), ...managerPresenters(),
					status_tone: (r) => PROJECT_TONE[r.status] || 'neutral',
					priority_tone: (r) => PRIORITY_TONE[r.priority] || 'neutral',
					active_tasks_count: (r) => Math.max(0, (Number(r.tasks_count) || 0) - (Number(r.completed_tasks_count) || 0)),
					is_overdue: (r) => isProjectOverdue(r, today),
					progress_tone: (r) => computeProjectProgressTone(r, today),
					risk_closed: (r) => computeProjectDelayRisk(r, today) === 'closed',
					risk_overdue: (r) => computeProjectDelayRisk(r, today) === 'overdue',
					risk_at_risk: (r) => computeProjectDelayRisk(r, today) === 'at_risk',
					risk_on_track: (r) => computeProjectDelayRisk(r, today) === 'on_track'
				};
			},
			tasks: () => {
				const hasAssignee = (r) => Boolean(r.assignee_id && emp(r.assignee_id));
				return {
					project_name: (r) => idx.projects.get(r.project_id)?.name || '',
					assignee_name: (r) => (r.assignee_id ? (emp(r.assignee_id)?.full_name || '') : ''),
					has_assignee: hasAssignee, is_unassigned: (r) => !hasAssignee(r),
					is_overdue: (r) => Boolean(r.is_overdue),
					status_tone: (r) => TASK_TONE[r.status] || 'neutral',
					priority_tone: (r) => PRIORITY_TONE[r.priority] || 'neutral'
				};
			},
			activity_logs: () => ({ actor_name: (r) => emp(r.actor_employee_id)?.full_name || '' })
		};
		return map[entity]?.() || null;
	};

	MeridianRelations.prototype._attach = function (entity) {
		const store = entity && !this._attached.has(entity) && this._store(entity);
		if (!store || typeof store.setPresenters !== 'function') return;
		const computed = this._presentersFor(entity);
		if (computed) store.setPresenters({ computed });
		this._attached.add(entity);
	};

	MeridianRelations.prototype._attachAvailable = function () {
		for (const el of this.dom.querySelectorAll('[data-ashlar-data-store]')) this._attach(entityFromStoreId(el.id));
	};

	MeridianRelations.prototype._hydrateOne = function (name) {
		const store = this._index[name] && (this._loaded.delete(name), this._store(name));
		if (!store) return Promise.resolve();
		const job = store.getAll({}).then((res) => {
			if (!this._alive() || !Array.isArray(res?.data)) return;
			const map = this._index[name]; map.clear();
			for (const rec of res.data) if (rec?.id != null) map.set(rec.id, rec);
			this._loaded.add(name);
		}).catch(() => {});
		this._hydrating = Promise.all([this._hydrating, job]).then(() => {});
		return job;
	};

	MeridianRelations.prototype._hydrateAllAndRefresh = function () {
		this._attachAvailable();
		this._hydrating = Promise.all(LOOKUP_STORES.map((n) => this._hydrateOne(n))).then(() => {
			if (!this._alive()) return;
			for (const list of Object.values(DEPENDENTS)) for (const dep of list) this._dirtyDependents.add(dep);
			this._flushRefresh();
		});
	};

	MeridianRelations.prototype._onReadyBubble = function ({ detail }) {
		const entity = entityFromStoreId(detail?.store);
		if (entity) { this._attach(entity); if (this._index[entity]) this._hydrateOne(entity).then(() => this._queueDependents(entity)); }
	};

	MeridianRelations.prototype._onSynced = function ({ detail = {} }) {
		const entity = !detail.meta?.presenterRefresh && entityFromStoreId(detail.store);
		if (entity && this._index[entity]) this._hydrateOne(entity).then(() => this._queueDependents(entity));
	};

	MeridianRelations.prototype._onMutated = function ({ detail = {} }, kind) {
		const entity = entityFromStoreId(detail.store), map = entity && this._index[entity];
		if (!map) return;
		if (kind === 'deleted') for (const id of (detail.ids || (detail.id != null ? [detail.id] : []))) map.delete(id);
		else if (detail.record) {
			if (detail.previous && detail.previous.id !== detail.record.id) map.delete(detail.previous.id);
			if (!isTempId(detail.record.id)) map.set(detail.record.id, { ...detail.record });
		}
		this._queueDependents(entity);
	};

	MeridianRelations.prototype._queueDependents = function (entity) {
		for (const dep of DEPENDENTS[entity] || []) this._dirtyDependents.add(dep);
		if (DEPENDENTS[entity]) this._flushRefresh();
	};

	MeridianRelations.prototype._emitPresenterRefresh = function () {
		if (!this._alive() || !this._dirtyDependents.size) return;
		const targets = Array.from(this._dirtyDependents); this._dirtyDependents.clear();
		for (const dep of targets) {
			const coordEl = this.dom.querySelector('[data-ashlar-data-coordinator="' + dep + '"]');
			if (coordEl) dispatch(coordEl, 'ashlar-data-store:synced', { store: storeIdFor(dep), added: 0, deleted: 0, changed: true, meta: { presenterRefresh: true } });
		}
	};

	MeridianRelations.prototype.destroy = function () {
		if (this._ac.signal.aborted) return;
		this._ac.abort();
		for (const name of LOOKUP_STORES) this._index[name].clear();
		this._attached.clear(); this._dirtyDependents.clear();
		delete this.dom[DOM_ATTRIBUTE];
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianRelations, 'meridian-relations', { attributes: ATTRIBUTES });
})();
