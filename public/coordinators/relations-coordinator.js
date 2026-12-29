/**
 * Meridian Operations — Relational Presenters Coordinator (`data-meridian-relations`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Problem it solves: Registers virtual relational fields (`setPresenters`) on
 *    stores that have foreign keys (`category_name`, `customer_name`, `product_name`,
 *    `order_number`, `manager_name`, `project_name`, `assignee_name`, `actor_name`) and cascades
 *    refreshes to bound views when a referenced record changes (Scenarios A and C).
 * 2. Why declarative HTML is not enough: `data-store` executes `decorateRecords` synchronously per
 *    store, so cross-linking between sibling stores requires a mediator on the shared subtree.
 * 3. Events listened to (on `this.dom`): `ashlar-data-store:ready` (capture & bubble),
 *    `ashlar-data-store:loaded`, `ashlar-data-store:synced`, `ashlar-data-store:created`,
 *    `ashlar-data-store:updated`, `ashlar-data-store:deleted`, `meridian-data:ready`, `meridian-demo-reset:completed`,
 *    and single / bulk delete requests before they reach the native coordinator or store.
 * 4. Emits `ashlar-data-store:synced` for presenter refreshes and relational delete rejections
 *    (`meridian-customers:delete-rejected`, `meridian-product-categories:delete-rejected`,
 *    `meridian-products:delete-rejected`, `meridian-orders:delete-rejected`) when dependent records
 *    would be orphaned or indexes are not loaded.
 *    Exposes read-only CQS query helpers `records(entity)` and `isLoaded(entity)`.
 * 5. Strict boundaries: Performs no IndexedDB writes, knows nothing about rollup formulas, modals, or toasts.
 *    Zero `document.*` selectors/listeners, zero hardcoded UI text in JS.
 */
import { storeIdFor, entityFromStoreId } from '../models/persistence-model.js';
import { message } from '../models/messages.js';
import { computeStockState, computeProductMargin } from '../models/catalog-model.js';

(function () {
	'use strict';

	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, createBatcher, dispatch } = window.Ashlar;

	const DOM_SELECTOR = 'data-meridian-relations';
	const DOM_ATTRIBUTE = 'meridianRelations';

	const LOOKUP_STORES = ['customers', 'product_categories', 'products', 'orders', 'order_items', 'payments', 'employees', 'projects'];

	const DEPENDENTS = {
		customers: ['orders', 'order_items', 'payments', 'projects'],
		product_categories: ['products'],
		products: ['order_items'],
		orders: ['order_items', 'payments'],
		employees: ['employees', 'projects', 'tasks', 'activity_logs'],
		projects: ['tasks']
	};

	const DELETE_GUARDS = {
		customers: {
			deps: [['orders', 'customer_id'], ['projects', 'customer_id']],
			event: 'meridian-customers:delete-rejected'
		},
		product_categories: {
			deps: [['products', 'category_id']],
			event: 'meridian-product-categories:delete-rejected'
		},
		products: {
			deps: [['order_items', 'product_id']],
			event: 'meridian-products:delete-rejected'
		},
		orders: {
			deps: [['payments', 'order_id']],
			event: 'meridian-orders:delete-rejected'
		}
	};

	const ATTRIBUTES = {
		'data-meridian-relations': {
			type: 'marker',
			description: 'Attaches cross-store computed presenters and cascades presenter refreshes across sibling coordinators'
		}
	};
	const ATTR_SPEC = attrSpec(ATTRIBUTES);

	function MeridianRelations(dom) {
		this.dom = dom;
		defineAttrs(this, dom, ATTR_SPEC);

		this._destroyed = false;
		this._listeners = [];
		this._attached = new Set();
		this._dirtyDependents = new Set();
		this._hydrating = Promise.resolve();

		this._index = Object.create(null);
		this._loaded = new Set();
		for (const name of LOOKUP_STORES) {
			this._index[name] = new Map();
		}

		this._flushRefresh = createBatcher(() => this._emitPresenterRefresh());

		for (const source of ['ashlar-data-coordinator', 'ashlar-data-store']) {
			this._on(source + ':request-delete', e => this._guardRelationalDelete(e, [e.detail?.id]), true);
			this._on(source + ':request-bulk-delete', e => this._guardRelationalDelete(e, e.detail?.ids), true);
		}

		this._on('ashlar-data-store:ready', (e) => this._onReadyCapture(e), true);
		this._on('ashlar-data-store:ready', (e) => this._onReadyBubble(e));
		this._on('ashlar-data-store:loaded', (e) => this._onReadyBubble(e));
		this._on('ashlar-data-store:synced', (e) => this._onSynced(e));
		this._on('ashlar-data-store:created', (e) => this._onMutated(e, 'created'));
		this._on('ashlar-data-store:updated', (e) => this._onMutated(e, 'updated'));
		this._on('ashlar-data-store:deleted', (e) => this._onMutated(e, 'deleted'));
		this._on('meridian-data:ready', () => this._hydrateAllAndRefresh());
		this._on('meridian-demo-reset:completed', () => this._hydrateAllAndRefresh());

		this._attachAvailable();
	}

	Object.defineProperty(MeridianRelations.prototype, 'settled', {
		get: function () {
			return this._hydrating;
		}
	});

	MeridianRelations.prototype._alive = function () {
		return !this._destroyed && (!this.dom[DOM_ATTRIBUTE] || this.dom[DOM_ATTRIBUTE] === this);
	};

	MeridianRelations.prototype._on = function (name, handler, useCapture) {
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

	MeridianRelations.prototype._store = function (entity) {
		const el = this.dom.querySelector('[data-ashlar-data-store]#' + storeIdFor(entity));
		return (el && el.ashlarDataStore) ? el.ashlarDataStore : null;
	};

	MeridianRelations.prototype.records = function (entity) {
		const map = this._index[entity];
		return map ? Array.from(map.values()) : [];
	};

	MeridianRelations.prototype.isLoaded = function (entity) {
		return this._loaded.has(entity);
	};

	// Delete commands are not cancelable. Stop a rejected batch in capture,
	// before Ashlar starts an optimistic write or forwards it to the connector.
		MeridianRelations.prototype._guardRelationalDelete = function (event, ids) {
			const coordinator = event.target.closest('[data-ashlar-data-coordinator]');
			const entity = coordinator?.getAttribute('data-ashlar-data-coordinator');
			const rule = entity && DELETE_GUARDS[entity];
			if (!rule || !Array.isArray(ids) || !ids.length) return;
			const resetting = Boolean(this.dom.closest('[data-meridian-demo-reset-busy]'));
			if (resetting && event.type === 'ashlar-data-store:request-bulk-delete') return;

			const targets = new Set(ids);
			const ready = !resetting && rule.deps.every(([dep]) => this._loaded.has(dep));
			const linked = rule.deps.some(([dep, fk]) =>
				Array.from(this._index[dep].values()).some(record => targets.has(record[fk])));
			if (ready && !linked) return;

			event.stopImmediatePropagation();
			dispatch(coordinator, rule.event, { ids, reason: ready ? 'linked' : 'error' });
		};

		MeridianRelations.prototype._presentersFor = function (entity) {
			const idx = this._index;
			if (entity === 'customers') {
				const encoded = (value) => value ? window.Ashlar.ashlarObfuscator.obfuscate(value, { codec: 'base64' }) : '';
				return {
					email_encoded: (r) => encoded(r.email),
					email_href: (r) => r.email ? encoded('mailto:' + r.email) : '',
					phone_encoded: (r) => encoded(r.phone),
					phone_href: (r) => r.phone ? encoded('tel:' + r.phone) : '',
					status_tone: (r) => ({ Active: 'success', Inactive: 'neutral', Suspended: 'warning' })[r.status] || 'neutral'
				};
			}
			if (entity === 'products') {
				const dom = this.dom;
				const stateOf = (r) => r.stock_state || computeStockState(r.stock_qty, r.min_stock_qty);
				return {
					category_name: (r) => idx.product_categories.get(r.category_id)?.name || '',
					category_code: (r) => idx.product_categories.get(r.category_id)?.code || '',
					status_tone: (r) => ({ Active: 'success', Inactive: 'neutral', Discontinued: 'error' })[r.status] || 'neutral',
					stock_tone: (r) => ({ in_stock: 'success', low_stock: 'warning', out_of_stock: 'error' })[stateOf(r)] || 'neutral',
					stock_label: (r) => message(dom, 'stock-' + stateOf(r)),
					unit_margin: (r) => computeProductMargin(r.sale_price, r.cost_price).unit_margin,
					margin_pct: (r) => computeProductMargin(r.sale_price, r.cost_price).margin_pct
				};
			}
			if (entity === 'orders') return {
				customer_name: (r) => idx.customers.get(r.customer_id)?.company_name || '',
				customer_status: (r) => idx.customers.get(r.customer_id)?.status || '',
				customer_status_tone: (r) => ({ Active: 'success', Inactive: 'neutral', Suspended: 'warning' })[idx.customers.get(r.customer_id)?.status] || 'neutral',
				status_tone: (r) => ({ Draft: 'neutral', Pending: 'warning', Approved: 'info', Processing: 'info', Completed: 'success', Cancelled: 'error' })[r.status] || 'neutral',
				payment_status_tone: (r) => ({ Paid: 'success', Partial: 'warning', Unpaid: 'error' })[r.payment_status] || 'neutral',
				can_approve: (r) => r.status === 'Draft' || r.status === 'Pending',
				can_process: (r) => r.status === 'Approved',
				can_complete: (r) => r.status === 'Approved' || r.status === 'Processing',
				can_cancel: (r) => r.status !== 'Cancelled' && r.status !== 'Completed',
				can_record_payment: (r) => r.status !== 'Cancelled' && Number(r.outstanding_amount) > 0,
				payment_option_label: (r) => {
					const cust = idx.customers.get(r.customer_id)?.company_name || r.customer_id || '';
					const out = Number(r.outstanding_amount || 0).toFixed(2);
					return `${r.order_number} — ${cust} (${r.status}, ${out})`;
				}
			};
			if (entity === 'order_items') return {
				order_number: (r) => idx.orders.get(r.order_id)?.order_number || '',
				order_status: (r) => idx.orders.get(r.order_id)?.status || '',
				order_status_tone: (r) => ({ Draft: 'neutral', Pending: 'warning', Approved: 'info', Processing: 'info', Completed: 'success', Cancelled: 'error' })[idx.orders.get(r.order_id)?.status] || 'neutral',
				order_created_at: (r) => idx.orders.get(r.order_id)?.created_at || '',
				order_customer_id: (r) => idx.orders.get(r.order_id)?.customer_id || '',
				order_customer_name: (r) => {
					const ord = idx.orders.get(r.order_id);
					return ord ? (idx.customers.get(ord.customer_id)?.company_name || '') : '';
				},
				product_name: (r) => idx.products.get(r.product_id)?.name || '',
				product_sku: (r) => idx.products.get(r.product_id)?.sku || '',
				product_status: (r) => idx.products.get(r.product_id)?.status || '',
				product_status_tone: (r) => ({ Active: 'success', Inactive: 'neutral', Discontinued: 'error' })[idx.products.get(r.product_id)?.status] || 'neutral'
			};
			if (entity === 'payments') return {
				customer_name: (r) => idx.customers.get(r.customer_id)?.company_name || '',
				customer_status: (r) => idx.customers.get(r.customer_id)?.status || '',
				customer_status_tone: (r) => ({ Active: 'success', Inactive: 'neutral', Suspended: 'warning' })[idx.customers.get(r.customer_id)?.status] || 'neutral',
				order_number: (r) => idx.orders.get(r.order_id)?.order_number || '',
				order_status: (r) => idx.orders.get(r.order_id)?.status || '',
				order_status_tone: (r) => ({ Draft: 'neutral', Pending: 'warning', Approved: 'info', Processing: 'info', Completed: 'success', Cancelled: 'error' })[idx.orders.get(r.order_id)?.status] || 'neutral',
				order_payment_status: (r) => idx.orders.get(r.order_id)?.payment_status || '',
				order_payment_status_tone: (r) => ({ Paid: 'success', Partial: 'warning', Unpaid: 'error' })[idx.orders.get(r.order_id)?.payment_status] || 'neutral',
				order_total: (r) => idx.orders.get(r.order_id)?.total ?? 0,
				order_paid_amount: (r) => idx.orders.get(r.order_id)?.paid_amount ?? 0,
				order_outstanding_amount: (r) => idx.orders.get(r.order_id)?.outstanding_amount ?? 0,
				order_refunded_amount: (r) => idx.orders.get(r.order_id)?.refunded_amount ?? 0,
				status_tone: (r) => ({ Completed: 'success', Pending: 'warning', Failed: 'error', Refunded: 'neutral' })[r.status] || 'neutral',
				can_mark_completed: (r) => r.status !== 'Completed' && idx.orders.get(r.order_id)?.status !== 'Cancelled',
				can_mark_refunded: (r) => r.status === 'Completed'
			};
			if (entity === 'employees') return {
				manager_name: (r) => (r.manager_id ? (idx.employees.get(r.manager_id)?.full_name || '') : '')
			};
			if (entity === 'projects') return {
				customer_name: (r) => idx.customers.get(r.customer_id)?.company_name || '',
				manager_name: (r) => idx.employees.get(r.manager_id)?.full_name || ''
			};
			if (entity === 'tasks') return {
				project_name: (r) => idx.projects.get(r.project_id)?.name || '',
				assignee_name: (r) => (r.assignee_id ? (idx.employees.get(r.assignee_id)?.full_name || '') : '')
			};
			if (entity === 'activity_logs') return {
				actor_name: (r) => idx.employees.get(r.actor_employee_id)?.full_name || ''
			};
			return null;
		};

		MeridianRelations.prototype._attach = function (entity) {
			if (!entity || this._attached.has(entity)) return;
			const store = this._store(entity);
			if (!store || typeof store.setPresenters !== 'function') return;
			const computed = this._presentersFor(entity);
			if (computed) store.setPresenters({ computed });
			this._attached.add(entity);
		};

		MeridianRelations.prototype._attachAvailable = function () {
			for (const el of this.dom.querySelectorAll('[data-ashlar-data-store]')) {
				const entity = entityFromStoreId(el.id);
				if (entity) this._attach(entity);
			}
		};

		MeridianRelations.prototype._hydrateOne = function (name) {
			if (!this._index[name]) return Promise.resolve();
			this._loaded.delete(name);
			const store = this._store(name);
			if (!store) return Promise.resolve();
			const job = store.getAll({}).then((res) => {
				if (!this._alive() || !res || !Array.isArray(res.data)) return;
				const map = this._index[name];
				map.clear();
				for (const rec of res.data) {
					if (rec && rec.id != null) map.set(rec.id, rec);
				}
				this._loaded.add(name);
			}).catch(() => { });
			this._hydrating = Promise.all([this._hydrating, job]).then(() => { });
			return job;
		};

		MeridianRelations.prototype._hydrateAllAndRefresh = function () {
			this._attachAvailable();
			const jobs = LOOKUP_STORES.map((name) => this._hydrateOne(name));
			this._hydrating = Promise.all(jobs).then(() => {
				if (!this._alive()) return;
				for (const list of Object.values(DEPENDENTS)) {
					for (const dep of list) this._dirtyDependents.add(dep);
				}
				this._flushRefresh();
			});
		};

		MeridianRelations.prototype._onReadyCapture = function (e) {
			const entity = entityFromStoreId(e && e.detail && e.detail.store);
			if (entity) this._attach(entity);
		};

		MeridianRelations.prototype._onReadyBubble = function (e) {
			const entity = entityFromStoreId(e && e.detail && e.detail.store);
			if (!entity) return;
			this._attach(entity);
			if (this._index[entity]) {
				this._hydrateOne(entity).then(() => this._queueDependents(entity));
			}
		};

		MeridianRelations.prototype._onSynced = function (e) {
			const detail = (e && e.detail) || {};
			if (detail.meta && detail.meta.presenterRefresh) return;
			const entity = entityFromStoreId(detail.store);
			if (entity && this._index[entity]) {
				this._hydrateOne(entity).then(() => this._queueDependents(entity));
			}
		};

		MeridianRelations.prototype._onMutated = function (e, kind) {
			const detail = (e && e.detail) || {};
			const entity = entityFromStoreId(detail.store);
			const map = entity && this._index[entity];
			if (!map) return;

			if (kind === 'deleted') {
				const ids = detail.ids || (detail.id != null ? [detail.id] : []);
				for (const id of ids) map.delete(id);
			} else if (detail.record) {
				if (detail.previous && detail.previous.id !== detail.record.id) {
					map.delete(detail.previous.id);
				}
				if (!String(detail.record.id).startsWith('_temp_')) {
					map.set(detail.record.id, { ...detail.record });
				}
			}

			this._queueDependents(entity);
		};

		MeridianRelations.prototype._queueDependents = function (entity) {
			const deps = DEPENDENTS[entity];
			if (!deps) return;
			for (const dep of deps) this._dirtyDependents.add(dep);
			this._flushRefresh();
		};

		MeridianRelations.prototype._emitPresenterRefresh = function () {
			if (!this._alive() || !this._dirtyDependents.size) return;
			const targets = Array.from(this._dirtyDependents);
			this._dirtyDependents.clear();

			for (const dep of targets) {
				const coordEl = this.dom.querySelector('[data-ashlar-data-coordinator="' + dep + '"]');
				if (coordEl) {
					dispatch(coordEl, 'ashlar-data-store:synced', {
						store: storeIdFor(dep),
						added: 0,
						deleted: 0,
						changed: true,
						meta: { presenterRefresh: true }
					});
				}
			}
		};

		MeridianRelations.prototype.destroy = function () {
			if (this._destroyed) return;
			this._destroyed = true;
			for (const [name, listener, cap] of this._listeners) {
				this.dom.removeEventListener(name, listener, cap);
			}
			this._listeners = [];
			for (const name of LOOKUP_STORES) this._index[name].clear();
			this._attached.clear();
			this._dirtyDependents.clear();
			delete this.dom[DOM_ATTRIBUTE];
		};

		registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianRelations, 'meridian-relations', {
			attributes: ATTRIBUTES
		});
	}) ();
