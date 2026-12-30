/**
 * Meridian Operations — Local Persistence Transport Adapter (`data-meridian-local-persistence`)
 * §9.5: 1) Registers egress mappers, allocates monotonic canonical IDs, and acks outbound
 * writes for static `data/*.json` stores (GET sync stays 100% native in `api-connector`).
 * 2) Static `.json` files return 405 on POST/PUT/DELETE, which would roll back IndexedDB.
 * 3) Listens on `this.dom` for store `request-create|update` payload coercion (capture), connector write requests, store ready/error/mutation events,
 * coordinator request-* tracking (bubble phase so capture guards can reject first), and `meridian-demo-reset:completed`.
 * 4) Dispatches `ashlar-api-connector:created|updated|deleted|bulk-deleted` and `meridian-data:ready`.
 * 5) Pure rules live in `models/persistence-model.js`. Zero `document.*`, zero UI text.
 */
import { ENTITIES, PREFIXES, SEQ_STORAGE_KEY, storeIdFor, entityFromStoreId, coercePayload, createDefaults, computeEntityMaxSeq, formatCanonicalId } from '../models/persistence-model.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, registerDataMapper, dispatch } = window.Ashlar;
	const DOM_SELECTOR = 'data-meridian-local-persistence', DOM_ATTRIBUTE = 'meridianLocalPersistence';
	const STATE_ATTR = 'data-meridian-local-persistence-state', ERROR_ATTR = 'data-meridian-local-persistence-error';
	const ATTRIBUTES = {
		[DOM_SELECTOR]: { type: 'marker', description: 'Adapts outbound writes for static JSON stores' },
		[STATE_ATTR]: { prop: 'state', type: 'enum', values: ['booting', 'ready'], fallback: 'booting', description: 'Boot readiness state' },
		[ERROR_ATTR]: { prop: 'hasError', type: 'boolean', description: 'Present when a child store fails init/sync' }
	};
	const ATTR_SPEC = attrSpec(ATTRIBUTES);
	const readSeq = () => { try { const p = JSON.parse(localStorage.getItem(SEQ_STORAGE_KEY) || '{}'); return p && typeof p === 'object' ? p : {}; } catch (_) { return {}; } };
	const writeSeq = (map) => { try { localStorage.setItem(SEQ_STORAGE_KEY, JSON.stringify(map)); } catch (_) {} };

	function MeridianLocalPersistence(dom) {
		this.dom = dom; defineAttrs(this, dom, ATTR_SPEC);
		this._ac = new AbortController(); this._maxSeq = Object.assign(Object.create(null), readSeq()); this._inflight = [];
		const { signal } = this._ac, on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });

		dom.setAttribute(STATE_ATTR, 'booting');
		if (typeof registerDataMapper === 'function') {
			for (const entity of ENTITIES) {
				this._maxSeq[entity] = Math.max(0, Math.trunc(Number(this._maxSeq[entity]) || 0));
				registerDataMapper(entity, { ingress: (r) => r, egress: (r) => coercePayload(entity, r) });
				dom.querySelector(`[data-ashlar-data-coordinator="${entity}"]`)?.ashlarDataCoordinator?.refreshMapper();
			}
		}

		on('ashlar-data-coordinator:request-create', () => this._track(2));
		for (const op of ['update', 'delete', 'bulk-delete']) on('ashlar-data-coordinator:request-' + op, () => this._track(1));
		for (const ev of ['created', 'updated', 'deleted']) on('ashlar-data-store:' + ev, () => this._ack());
		on('ashlar-data-store:mutation-error', () => { this._ack(); this._fail(); });
		for (const ev of ['sync-error', 'initialization-error']) on('ashlar-data-store:' + ev, () => this._fail());
		for (const op of ['create', 'update']) on('ashlar-data-store:request-' + op, (e) => {
			const entity = entityFromStoreId(e.target?.id);
			if (entity && e.detail?.data && typeof e.detail.data === 'object') e.detail.data = coercePayload(entity, e.detail.data);
		}, true);
		on('ashlar-api-connector:request-query', (e) => e.stopImmediatePropagation(), true);
		for (const op of ['create', 'update', 'delete', 'bulk-delete']) on('ashlar-api-connector:request-' + op, (e) => this._intercept(e, op), true);
		on('meridian-demo-reset:completed', () => this._syncSequences(true));

		const waiters = ENTITIES.map((entity) => new Promise((resolve) => {
			const el = dom.querySelector('#' + storeIdFor(entity));
			if (!el || el.ashlarDataStore?.isLoaded) return resolve();
			for (const ev of ['ready', 'sync-error', 'initialization-error']) el.addEventListener('ashlar-data-store:' + ev, resolve, { once: true, signal });
		}));
		this.ready = Promise.all(waiters).then(() => this._syncSequences(false)).then(() => {
			if (signal.aborted) return;
			dom.setAttribute(STATE_ATTR, 'ready'); dispatch(dom, 'meridian-data:ready', { entities: ENTITIES });
		});
	}

	Object.defineProperty(MeridianLocalPersistence.prototype, 'settled', {
		get: async function () {
			await this.ready;
			while (this._inflight.length) await Promise.all(this._inflight.slice());
			const jobs = Array.from(this.dom.querySelectorAll('[data-ashlar-data-store]'), (el) => el.ashlarDataStore?.settled).filter(Boolean);
			if (jobs.length) await Promise.all(jobs);
		}
	});
	MeridianLocalPersistence.prototype._store = function (entity) { return this.dom.querySelector('#' + storeIdFor(entity))?.ashlarDataStore || null; };
	MeridianLocalPersistence.prototype._fail = function () { if (!this._ac.signal.aborted) this.dom.setAttribute(ERROR_ATTR, ''); };
	MeridianLocalPersistence.prototype._syncSequences = async function (reset) {
		if (this._ac.signal.aborted) return;
		const persisted = reset ? {} : readSeq();
		const actLogs = (await this._store('activity_logs')?.getAll({}).catch(() => null))?.data || [];
		await Promise.all(ENTITIES.map(async (entity) => {
			const records = (await this._store(entity)?.getAll({}).catch(() => null))?.data || [];
			const floor = reset ? 0 : Math.max(this._maxSeq[entity] || 0, Number(persisted[entity]) || 0);
			this._maxSeq[entity] = computeEntityMaxSeq(entity, records, actLogs, floor);
		}));
		if (!this._ac.signal.aborted) writeSeq(this._maxSeq);
	};
	MeridianLocalPersistence.prototype._intercept = function (e, op) {
		e.stopImmediatePropagation();
		const connectorEl = e.target, detail = e.detail || {}, meta = detail.meta || null;
		let eventName = 'ashlar-api-connector:' + op + 'd', payload = { message: null, meta };
		if (op === 'create') {
			const entity = connectorEl.closest('[data-ashlar-data-coordinator]')?.getAttribute('data-ashlar-data-coordinator');
			if (!entity || !PREFIXES[entity]) return;
			const nextNum = (this._maxSeq[entity] || 0) + 1; this._maxSeq[entity] = nextNum; writeSeq(this._maxSeq);
			const id = formatCanonicalId(entity, nextNum);
			payload = { record: coercePayload(entity, { ...createDefaults(entity, id), ...(detail.data || {}), id }), tempId: meta?.tempId, message: null, meta: meta || {} };
		} else if (op === 'update') {
			payload = { record: null, id: detail.id, message: null, meta };
		} else {
			eventName = op === 'bulk-delete' ? 'ashlar-api-connector:bulk-deleted' : 'ashlar-api-connector:deleted';
			payload = { response: { ok: true }, ...(op === 'bulk-delete' ? { ids: detail.ids } : { id: detail.id }), message: null, meta };
		}
		queueMicrotask(() => { if (!this._ac.signal.aborted) dispatch(connectorEl, eventName, payload); });
	};
	MeridianLocalPersistence.prototype._track = function (steps) {
		for (let i = 0; i < steps; i++) { let resolve; const p = new Promise((r) => { resolve = r; }); p._resolve = resolve; this._inflight.push(p); }
	};
	MeridianLocalPersistence.prototype._ack = function () { if (this._inflight.length) this._inflight.shift()._resolve(); };
	MeridianLocalPersistence.prototype.destroy = function () {
		this._ac.abort(); this.dom.removeAttribute(STATE_ATTR); this.dom.removeAttribute(ERROR_ATTR);
		while (this._inflight.length) this._inflight.shift()._resolve();
		delete this.dom[DOM_ATTRIBUTE];
	};
	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianLocalPersistence, 'meridian-local-persistence', { attributes: ATTRIBUTES });
})();
