/**
 * Meridian Operations — Local Persistence Transport Adapter (`data-meridian-local-persistence`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Problem it solves: Registers egress mappers from `persistence-model.js` for the 10 stores,
 *    maintains monotonic canonical ID allocation (never reusing deleted IDs across reloads), and
 *    adapts outgoing write events (`ashlar-api-connector:request-create|update|delete|query`) for
 *    static `.json` hosting while leaving `request-sync` hydration 100% to `api-connector`.
 * 2. Why declarative HTML is not enough: Static servers (`data/*.json`) serve `GET` sync natively
 *    via `api-connector`, whereas `POST/PUT/DELETE` to a `.json` file returns `405` and would
 *    trigger an optimistic rollback in `data-coordinator`.
 * 3. Events listened to (on `this.dom`): `ashlar-data-store:ready`, `ashlar-data-store:sync-error`,
 *    `ashlar-data-store:initialization-error`, `meridian-demo-reset:completed`, and in capture phase:
 *    `ashlar-api-connector:request-query|request-create|request-update|request-delete|request-bulk-delete`,
 *    plus `ashlar-data-coordinator:request-*` for `.settled` tracking.
 * 4. Commands and events dispatched (CQS): Standard connector responses `ashlar-api-connector:created`
 *    (so native `data-coordinator` performs `_temp_*` -> `cus-033` id-swap itself!), `:updated`,
 *    `:deleted`, `:bulk-deleted`, and `meridian-data:ready`.
 * 5. Strict boundaries: Delegates payload normalization, defaults, and high-water mark math to
 *    `models/persistence-model.js`. Performs no manual hydration, computes no rollups, writes no
 *    `activity_logs`, and manages no modals or toasts. Zero `document.*` calls, zero UI text.
 */
import {
	ENTITIES,
	PREFIXES,
	SEQ_STORAGE_KEY,
	storeIdFor,
	entityFromStoreId,
	coercePayload,
	createDefaults,
	computeEntityMaxSeq,
	formatCanonicalId
} from '../models/persistence-model.js';

(function () {
	'use strict';

	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, registerDataMapper, dispatch } = window.Ashlar;

	const DOM_SELECTOR = 'data-meridian-local-persistence';
	const DOM_ATTRIBUTE = 'meridianLocalPersistence';
	const STATE_ATTR = 'data-meridian-local-persistence-state';
	const ERROR_ATTR = 'data-meridian-local-persistence-error';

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
			description: 'Observable readiness state once all 10 child stores have loaded and synchronized high-water IDs'
		},
		'data-meridian-local-persistence-error': {
			prop: 'hasError',
			type: 'boolean',
			description: 'Present when a child store fails initialization or sync'
		}
	};
	const ATTR_SPEC = attrSpec(ATTRIBUTES);

	function readPersistedSeqMap() {
		try {
			const raw = window.localStorage?.getItem(SEQ_STORAGE_KEY);
			const parsed = raw ? JSON.parse(raw) : null;
			return (parsed && typeof parsed === 'object') ? parsed : {};
		} catch (_) {
			return {};
		}
	}

	function writePersistedSeqMap(seqMap) {
		try {
			window.localStorage?.setItem(SEQ_STORAGE_KEY, JSON.stringify(seqMap));
		} catch (_) {}
	}

	function MeridianLocalPersistence(dom) {
		this.dom = dom;
		defineAttrs(this, dom, ATTR_SPEC);

		this._destroyed = false;
		this._listeners = [];
		this._maxSeq = Object.assign(Object.create(null), readPersistedSeqMap());
		this._readyResolvers = Object.create(null);
		this._inflight = [];

		const waiters = [];
		for (const entity of ENTITIES) {
			this._maxSeq[entity] = Math.max(0, Math.trunc(Number(this._maxSeq[entity]) || 0));
			waiters.push(new Promise((resolve) => {
				this._readyResolvers[entity] = resolve;
			}));
		}

		this.dom.setAttribute(STATE_ATTR, 'booting');
		this._registerMappers();

		this._on('ashlar-data-coordinator:request-create', () => this._trackWrite(2), true);
		this._on('ashlar-data-coordinator:request-update', () => this._trackWrite(1), true);
		this._on('ashlar-data-coordinator:request-delete', () => this._trackWrite(1), true);
		this._on('ashlar-data-coordinator:request-bulk-delete', () => this._trackWrite(1), true);

		this._on('ashlar-data-store:created', () => this._ackWrite());
		this._on('ashlar-data-store:updated', () => this._ackWrite());
		this._on('ashlar-data-store:deleted', () => this._ackWrite());
		this._on('ashlar-data-store:mutation-error', () => { this._ackWrite(); this._fail(); });

		this._on('ashlar-api-connector:request-query', (e) => e.stopImmediatePropagation(), true);
		this._on('ashlar-api-connector:request-create', (e) => this._interceptCreate(e), true);
		this._on('ashlar-api-connector:request-update', (e) => this._interceptUpdate(e), true);
		this._on('ashlar-api-connector:request-delete', (e) => this._interceptDelete(e, false), true);
		this._on('ashlar-api-connector:request-bulk-delete', (e) => this._interceptDelete(e, true), true);

		this._on('ashlar-data-store:ready', (e) => this._onStoreReady(e));
		this._on('ashlar-data-store:sync-error', (e) => this._onStoreError(e));
		this._on('ashlar-data-store:initialization-error', (e) => this._onStoreError(e));
		this._on('meridian-demo-reset:completed', () => this._syncAllSequences(true));

		this.ready = Promise.all(waiters)
			.then(() => this._syncAllSequences(false))
			.then(() => {
				if (!this._alive()) return;
				this.dom.setAttribute(STATE_ATTR, 'ready');
				dispatch(this.dom, 'meridian-data:ready', { entities: ENTITIES });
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

	MeridianLocalPersistence.prototype._store = function (entity) {
		return this.dom.querySelector('[data-ashlar-data-store]#' + storeIdFor(entity))?.ashlarDataStore || null;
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
		for (const entity of ENTITIES) {
			registerDataMapper(entity, {
				ingress: (r) => r,
				egress: (r) => coercePayload(entity, r)
			});
			const coordEl = this.dom.querySelector('[data-ashlar-data-coordinator="' + entity + '"]');
			if (coordEl && coordEl.ashlarDataCoordinator) coordEl.ashlarDataCoordinator.refreshMapper();
		}
	};

	MeridianLocalPersistence.prototype._syncAllSequences = async function (resetHighWater) {
		if (!this._alive()) return;
		const persisted = resetHighWater ? {} : readPersistedSeqMap();
		const actStore = this._store('activity_logs');
		const actLogs = actStore ? ((await actStore.getAll({}).catch(() => null))?.data || []) : [];

		await Promise.all(ENTITIES.map(async (entity) => {
			const store = this._store(entity);
			const records = store ? ((await store.getAll({}).catch(() => null))?.data || []) : [];
			const floor = resetHighWater ? 0 : Math.max(this._maxSeq[entity] || 0, Number(persisted[entity]) || 0);
			this._maxSeq[entity] = computeEntityMaxSeq(entity, records, actLogs, floor);
		}));

		if (this._alive()) writePersistedSeqMap(this._maxSeq);
	};

	MeridianLocalPersistence.prototype._checkAlreadyLoaded = function () {
		for (const entity of ENTITIES) {
			const store = this._store(entity);
			if (store && store.isLoaded) {
				this._onStoreReady({ detail: { store: storeIdFor(entity) } });
			}
		}
	};

	MeridianLocalPersistence.prototype._onStoreReady = function (e) {
		const entity = entityFromStoreId(e && e.detail && e.detail.store);
		if (!entity) return;
		const resolveReady = this._readyResolvers[entity];
		if (resolveReady) {
			delete this._readyResolvers[entity];
			resolveReady();
		}
	};

	MeridianLocalPersistence.prototype._onStoreError = function (e) {
		this._fail();
		const entity = entityFromStoreId(e && e.detail && e.detail.store);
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
		writePersistedSeqMap(this._maxSeq);

		const canonicalId = formatCanonicalId(entity, nextNum);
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
