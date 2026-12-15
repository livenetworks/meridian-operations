/**
 * Meridian Operations — Local Persistence & Mapper Adapter (`data-meridian-local-persistence`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Проблем што го решава: Регистрира нумерички egress мапери за 10-те stores и ги адаптира
 *    излезните write настани (`ashlar-api-connector:request-create|update|delete|query`) за
 *    статички `.json` хостинг, оставајќи ја `request-sync` хидратацијата 100% на нативниот `api-connector`.
 * 2. Зошто не е доволен декларативен HTML: На статички сервер (`data/*.json`), `GET` sync работи
 *    нативно преку `api-connector`, но `POST/PUT/DELETE` кон `.json` фајл би вратил `405` и би
 *    предизвикал optimistic rollback во `data-coordinator`.
 * 3. Настани што ги слуша (на `this.dom`): `ashlar-data-store:ready`, `ashlar-data-store:sync-error`,
 *    `ashlar-data-store:initialization-error`, `meridian-demo-reset:completed`, и во capture фаза:
 *    `ashlar-api-connector:request-query|request-create|request-update|request-delete|request-bulk-delete`,
 *    како и `ashlar-data-coordinator:request-*` за следење на `settled`.
 * 4. Команди и настани што ги испраќа (CQS): Стандардни конекторски одговори `ashlar-api-connector:created`
 *    (со што нативниот `data-coordinator` сам прави `_temp_*` -> `cus-033` id-swap!), `:updated`,
 *    `:deleted`, `:bulk-deleted` и известување `meridian-data:ready`.
 * 5. Строги граници: Не прави рачна хидратација, не пресметува ролупи, не пишува `activity_logs`,
 *    не управува со модали или тостови. Нула `document.*` повици, нула хардкодиран UI текст.
 */
(function () {
	'use strict';

	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, registerDataMapper, dispatch } = window.Ashlar;

	const DOM_SELECTOR = 'data-meridian-local-persistence';
	const DOM_ATTRIBUTE = 'meridianLocalPersistence';
	const STATE_ATTR = 'data-meridian-local-persistence-state';
	const ERROR_ATTR = 'data-meridian-local-persistence-error';

	const PREFIXES = {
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
	};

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

	const ATTRIBUTES = {
		'data-meridian-local-persistence': {
			type: 'marker',
			description: 'Adapts outbound write requests for static JSON stores while leaving GET sync to api-connector'
		},
		'data-meridian-local-persistence-state': {
			prop: 'state',
			type: 'enum',
			values: ['booting', 'ready'],
			fallback: 'booting',
			description: 'Observable readiness state once all 10 child stores have loaded from cache or api-connector'
		},
		'data-meridian-local-persistence-error': {
			prop: 'hasError',
			type: 'boolean',
			description: 'Present when a child store fails initialization or sync'
		}
	};
	const ATTR_SPEC = attrSpec(ATTRIBUTES);

	function round2(n) {
		const v = Number(n);
		return Number.isFinite(v) ? Math.round((v + Number.EPSILON) * 100) / 100 : 0;
	}

	function coercePayload(entity, raw) {
		if (!raw || typeof raw !== 'object') return raw;
		const out = { ...raw };
		for (const field of (NUMERIC_FIELDS[entity] || [])) {
			if (Object.prototype.hasOwnProperty.call(out, field) && out[field] !== '' && out[field] != null) {
				const n = Number(out[field]);
				if (Number.isFinite(n)) out[field] = INTEGER_FIELDS.has(field) ? Math.trunc(n) : round2(n);
			}
		}
		if (entity === 'employees' && out.manager_id === '') out.manager_id = null;
		if (entity === 'tasks' && out.assignee_id === '') out.assignee_id = null;
		return out;
	}

	function createDefaults(entity, canonicalId) {
		const today = new Date().toISOString().slice(0, 10);
		const seq4 = (canonicalId.split('-')[1] || '0001').padStart(4, '0');
		if (entity === 'customers') return { status: 'Active', credit_limit: 0, registered_at: today, notes: '', orders_count: 0, active_orders_count: 0, total_ordered: 0, total_paid: 0, open_receivables: 0 };
		if (entity === 'product_categories') return { description: '', products_count: 0 };
		if (entity === 'products') return { status: 'Active', sale_price: 0, cost_price: 0, stock_qty: 0, min_stock_qty: 0, stock_state: 'out_of_stock' };
		if (entity === 'orders') return { order_number: 'ORD-2026-' + seq4, created_at: today, status: 'Draft', items_count: 0, subtotal: 0, tax: 0, total: 0, paid_amount: 0, refunded_amount: 0, outstanding_amount: 0, payment_status: 'Unpaid', notes: '' };
		if (entity === 'order_items') return { quantity: 1, unit_price: 0, discount_pct: 0, line_total: 0 };
		if (entity === 'payments') return { payment_number: 'PAY-2026-' + seq4, payment_date: today, amount: 0, method: 'Bank Transfer', status: 'Completed', reference_number: '', notes: '' };
		if (entity === 'employees') return { hire_date: today, status: 'Active', manager_id: null, projects_count: 0, active_tasks_count: 0, completed_tasks_count: 0, overdue_tasks_count: 0, workload_level: 'Idle' };
		if (entity === 'projects') return { start_date: today, due_date: today, status: 'Planning', priority: 'Medium', budget: 0, tasks_count: 0, completed_tasks_count: 0, overdue_tasks_count: 0, progress: 0 };
		if (entity === 'tasks') return { assignee_id: null, status: 'Todo', priority: 'Medium', start_date: today, due_date: today, completed_at: null, is_overdue: false };
		return {};
	}

	function MeridianLocalPersistence(dom) {
		this.dom = dom;
		defineAttrs(this, dom, ATTR_SPEC);

		this._destroyed = false;
		this._listeners = [];
		this._maxSeq = Object.create(null);
		this._readyResolvers = Object.create(null);
		this._inflight = [];

		const waiters = [];
		for (const entity of Object.keys(PREFIXES)) {
			this._maxSeq[entity] = 0;
			waiters.push(new Promise((resolve) => {
				this._readyResolvers[entity] = resolve;
			}));
		}

		this.dom.setAttribute(STATE_ATTR, 'booting');
		this._registerMappers();

		// Track local coordinator write lifecycle for deterministic `.settled` queries
		this._on('ashlar-data-coordinator:request-create', () => this._trackWrite(2), true); // temp create + id-swap update
		this._on('ashlar-data-coordinator:request-update', () => this._trackWrite(1), true);
		this._on('ashlar-data-coordinator:request-delete', () => this._trackWrite(1), true);
		this._on('ashlar-data-coordinator:request-bulk-delete', () => this._trackWrite(1), true);

		this._on('ashlar-data-store:created', () => this._ackWrite());
		this._on('ashlar-data-store:updated', () => this._ackWrite());
		this._on('ashlar-data-store:deleted', () => this._ackWrite());
		this._on('ashlar-data-store:mutation-error', () => { this._ackWrite(); this._fail(); });

		// Intercept static-JSON non-sync connector requests in capture phase; leave `request-sync` to api-connector!
		this._on('ashlar-api-connector:request-query', (e) => e.stopImmediatePropagation(), true);
		this._on('ashlar-api-connector:request-create', (e) => this._interceptCreate(e), true);
		this._on('ashlar-api-connector:request-update', (e) => this._interceptUpdate(e), true);
		this._on('ashlar-api-connector:request-delete', (e) => this._interceptDelete(e, false), true);
		this._on('ashlar-api-connector:request-bulk-delete', (e) => this._interceptDelete(e, true), true);

		this._on('ashlar-data-store:ready', (e) => this._onStoreReady(e));
		this._on('ashlar-data-store:sync-error', (e) => this._onStoreError(e));
		this._on('ashlar-data-store:initialization-error', (e) => this._onStoreError(e));
		this._on('meridian-demo-reset:completed', () => this._resyncAllSequences());

		this.ready = Promise.all(waiters).then(() => {
			if (!this._alive()) return;
			this.dom.setAttribute(STATE_ATTR, 'ready');
			dispatch(this.dom, 'meridian-data:ready', { entities: Object.keys(PREFIXES) });
		});

		this._checkAlreadyLoaded();
	}

	Object.defineProperty(MeridianLocalPersistence.prototype, 'settled', {
		get: function () {
			return this._waitSettled();
		}
	});

	MeridianLocalPersistence.prototype._alive = function () {
		return !this._destroyed && (!this.dom[DOM_ATTRIBUTE] || this.dom[DOM_ATTRIBUTE] === this);
	};

	MeridianLocalPersistence.prototype._on = function (name, handler, useCapture) {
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

	MeridianLocalPersistence.prototype._fail = function () {
		if (this._alive()) this.dom.setAttribute(ERROR_ATTR, '');
	};

	MeridianLocalPersistence.prototype._registerMappers = function () {
		if (typeof registerDataMapper !== 'function') return;
		for (const entity of Object.keys(PREFIXES)) {
			registerDataMapper(entity, {
				ingress: (r) => r,
				egress: (r) => coercePayload(entity, r)
			});
			const coordEl = this.dom.querySelector('[data-ashlar-data-coordinator="' + entity + '"]');
			if (coordEl && coordEl.ashlarDataCoordinator) coordEl.ashlarDataCoordinator.refreshMapper();
		}
	};

	MeridianLocalPersistence.prototype._syncSeqFromStore = function (entity) {
		const store = this.dom.querySelector('[data-ashlar-data-store]#' + entity)?.ashlarDataStore;
		if (!store) return Promise.resolve();
		const prefix = PREFIXES[entity];
		const re = new RegExp('^' + prefix + '-(\\d+)$');
		return store.getAll({}).then((res) => {
			if (!this._alive() || !res || !Array.isArray(res.data)) return;
			let max = 0;
			for (const r of res.data) {
				const m = r && r.id ? String(r.id).match(re) : null;
				if (m) max = Math.max(max, parseInt(m[1], 10));
			}
			this._maxSeq[entity] = max;
		}).catch(() => {});
	};

	MeridianLocalPersistence.prototype._resyncAllSequences = function () {
		for (const entity of Object.keys(PREFIXES)) {
			this._syncSeqFromStore(entity);
		}
	};

	MeridianLocalPersistence.prototype._checkAlreadyLoaded = function () {
		for (const entity of Object.keys(PREFIXES)) {
			const store = this.dom.querySelector('[data-ashlar-data-store]#' + entity)?.ashlarDataStore;
			if (store && store.isLoaded) {
				this._onStoreReady({ detail: { store: entity } });
			}
		}
	};

	MeridianLocalPersistence.prototype._onStoreReady = function (e) {
		const entity = e && e.detail && e.detail.store;
		if (!entity || !PREFIXES[entity]) return;
		const resolveReady = this._readyResolvers[entity];
		delete this._readyResolvers[entity];
		this._syncSeqFromStore(entity).finally(() => {
			if (resolveReady) resolveReady();
		});
	};

	MeridianLocalPersistence.prototype._onStoreError = function (e) {
		this._fail();
		const entity = e && e.detail && e.detail.store;
		const resolveReady = entity && this._readyResolvers[entity];
		if (resolveReady) {
			delete this._readyResolvers[entity];
			resolveReady();
		}
	};

	MeridianLocalPersistence.prototype._interceptCreate = function (e) {
		e.stopImmediatePropagation();
		const connectorEl = e.target;
		const coordEl = connectorEl.closest('[data-ashlar-data-coordinator]');
		const entity = coordEl && coordEl.getAttribute('data-ashlar-data-coordinator');
		if (!entity || !PREFIXES[entity]) return;

		const detail = e.detail || {};
		const meta = detail.meta || {};
		const raw = detail.data || {};

		const nextNum = (this._maxSeq[entity] || 0) + 1;
		this._maxSeq[entity] = nextNum;
		const canonicalId = PREFIXES[entity] + '-' + String(nextNum).padStart(3, '0');
		const record = coercePayload(entity, {
			...createDefaults(entity, canonicalId),
			...raw,
			id: canonicalId
		});

		queueMicrotask(() => {
			if (!this._alive()) return;
			dispatch(connectorEl, 'ashlar-api-connector:created', {
				record,
				tempId: meta.tempId,
				message: null,
				meta
			});
		});
	};

	MeridianLocalPersistence.prototype._interceptUpdate = function (e) {
		e.stopImmediatePropagation();
		const connectorEl = e.target;
		const detail = e.detail || {};
		queueMicrotask(() => {
			if (!this._alive()) return;
			dispatch(connectorEl, 'ashlar-api-connector:updated', {
				record: null,
				id: detail.id,
				message: null,
				meta: detail.meta || null
			});
		});
	};

	MeridianLocalPersistence.prototype._interceptDelete = function (e, isBulk) {
		e.stopImmediatePropagation();
		const connectorEl = e.target;
		const detail = e.detail || {};
		queueMicrotask(() => {
			if (!this._alive()) return;
			dispatch(connectorEl, isBulk ? 'ashlar-api-connector:bulk-deleted' : 'ashlar-api-connector:deleted', {
				response: { ok: true },
				...(isBulk ? { ids: detail.ids } : { id: detail.id }),
				message: null,
				meta: detail.meta || null
			});
		});
	};

	MeridianLocalPersistence.prototype._trackWrite = function (steps) {
		for (let i = 0; i < steps; i++) {
			let resolveFn;
			const p = new Promise((r) => { resolveFn = r; });
			p._resolve = resolveFn;
			this._inflight.push(p);
		}
	};

	MeridianLocalPersistence.prototype._ackWrite = function () {
		if (this._inflight.length) this._inflight.shift()._resolve();
	};

	MeridianLocalPersistence.prototype._waitSettled = async function () {
		await this.ready;
		while (this._inflight.length) await Promise.all(this._inflight.slice());
		const stores = [];
		for (const el of this.dom.querySelectorAll('[data-ashlar-data-store]')) {
			if (el.ashlarDataStore && el.ashlarDataStore.settled) stores.push(el.ashlarDataStore.settled);
		}
		if (stores.length) await Promise.all(stores);
	};

	MeridianLocalPersistence.prototype.destroy = function () {
		if (this._destroyed) return;
		this._destroyed = true;
		for (const [name, listener, cap] of this._listeners) {
			this.dom.removeEventListener(name, listener, cap);
		}
		this._listeners = [];
		this.dom.removeAttribute(STATE_ATTR);
		this.dom.removeAttribute(ERROR_ATTR);
		while (this._inflight.length) this._inflight.shift()._resolve();
		delete this.dom[DOM_ATTRIBUTE];
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianLocalPersistence, 'meridian-local-persistence', {
		attributes: ATTRIBUTES
	});
})();
