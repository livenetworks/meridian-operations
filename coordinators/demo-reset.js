/**
 * Meridian Operations — Demo Reset UI Coordinator (`data-meridian-demo-reset`)
 * §9.5: 1) Resets the 10 `meridian_*` stores and Meridian `localStorage` drafts/sequences from `#reset-demo-modal`.
 * 2) Multi-store delete + force-sync cannot be expressed declaratively without affecting co-hosted apps.
 * 3) Listens on `this.dom` for `submit` and during reset `ashlar-data-store:synced|ready|sync-error`.
 * 4) Dispatches `request-bulk-delete`, `request-force-sync`, `ashlar-modal:request-close`, `ashlar-toast:enqueue`, `meridian-demo-reset:completed`.
 * 5) Never calls `clearAll()`, parses JSON, or holds schemas. Zero `document.*`, zero UI text in JS.
 */
import { SEQ_STORAGE_KEY, isMeridianAutosaveKey } from '../models/persistence-model.js';
import { message } from '../models/messages.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, dispatch } = window.Ashlar;
	const DOM_SELECTOR = 'data-meridian-demo-reset';
	const DOM_ATTRIBUTE = 'meridianDemoReset';
	const BUSY_ATTR = 'data-meridian-demo-reset-busy';
	const ATTRIBUTES = {
		'data-meridian-demo-reset': { type: 'marker', description: 'Mediates #reset-demo-modal Meridian-scoped reset and toast feedback' },
		[BUSY_ATTR]: { prop: 'isBusy', type: 'boolean', description: 'Present while isolated reset and force-sync run' }
	};
	const ATTR_SPEC = attrSpec(ATTRIBUTES);

	function MeridianDemoReset(dom) {
		this.dom = dom;
		defineAttrs(this, dom, ATTR_SPEC);
		this._ac = new AbortController();
		dom.addEventListener('submit', (e) => {
			if (this._alive() && e.target?.closest?.('[' + DOM_SELECTOR + ']') === dom) this._onSubmit(e);
		}, { signal: this._ac.signal });
	}

	MeridianDemoReset.prototype._alive = function () {
		return !this._ac.signal.aborted && (!this.dom[DOM_ATTRIBUTE] || this.dom[DOM_ATTRIBUTE] === this);
	};

	MeridianDemoReset.prototype._setButtonBusy = function (modal, busy) {
		const btn = modal?.querySelector('[type="submit"]');
		if (!btn) return;
		btn.disabled = busy;
		busy ? btn.setAttribute('aria-busy', 'true') : btn.removeAttribute('aria-busy');
	};

	MeridianDemoReset.prototype._clearMeridianLocalState = function () {
		if (typeof window.localStorage === 'undefined') return;
		try {
			const keys = [];
			for (let i = 0; i < window.localStorage.length; i++) {
				const k = window.localStorage.key(i);
				if (k === SEQ_STORAGE_KEY || isMeridianAutosaveKey(k)) keys.push(k);
			}
			for (const k of keys) window.localStorage.removeItem(k);
		} catch (_) {}
	};

	MeridianDemoReset.prototype._resetMeridianStores = async function () {
		const storeEls = Array.from(this.dom.querySelectorAll('[data-ashlar-data-store]'));
		if (!storeEls.length) return 0;

		await Promise.all(storeEls.map(async (storeEl) => {
			const store = storeEl.ashlarDataStore;
			if (!store) return;
			const { data } = await store.getAll({});
			if (data.length) dispatch(storeEl, 'ashlar-data-store:request-bulk-delete', { ids: data.map((r) => r.id) });
		}));
		await Promise.all(storeEls.map((el) => el.ashlarDataStore?.settled));
		if (!this._alive()) return 0;

		const pending = new Set(storeEls.map((el) => el.id).filter(Boolean));
		if (pending.size) {
			await new Promise((resolve, reject) => {
				const syncAc = new AbortController();
				this._ac.signal.addEventListener('abort', () => { syncAc.abort(); reject(new Error('Destroyed')); }, { once: true, signal: syncAc.signal });
				const onDone = ({ detail: d }) => {
					if (d?.meta?.presenterRefresh || !d?.store || !pending.delete(d.store) || pending.size) return;
					syncAc.abort();
					resolve();
				};
				const onError = ({ detail: d }) => {
					if (!d?.store || !pending.has(d.store)) return;
					syncAc.abort();
					reject(new Error(d.error || 'Sync failed'));
				};
				this.dom.addEventListener('ashlar-data-store:synced', onDone, { signal: syncAc.signal });
				this.dom.addEventListener('ashlar-data-store:ready', onDone, { signal: syncAc.signal });
				this.dom.addEventListener('ashlar-data-store:sync-error', onError, { signal: syncAc.signal });
				for (const storeEl of storeEls) dispatch(storeEl, 'ashlar-data-store:request-force-sync', {});
			});
		}

		await Promise.all(storeEls.map((el) => el.ashlarDataStore?.settled));
		const counts = await Promise.all(storeEls.map((el) => (el.ashlarDataStore ? el.ashlarDataStore.count() : 0)));
		return counts.reduce((sum, n) => sum + n, 0);
	};

	MeridianDemoReset.prototype._enqueueToast = function (type, title, body) {
		if (!title && !body) return;
		const container = this.dom.querySelector('[data-ashlar-toast]');
		dispatch(this.dom, 'ashlar-toast:enqueue', { type, title, message: body, ...(container ? { container } : {}) });
	};

	MeridianDemoReset.prototype._onSubmit = function (e) {
		const modal = e.target?.closest?.('#reset-demo-modal');
		if (!modal || !this.dom.contains(modal)) return;
		e.preventDefault();
		if (!this.isBusy) this._executeReset(modal);
	};

	MeridianDemoReset.prototype._executeReset = async function (modal) {
		this.dom.setAttribute(BUSY_ATTR, '');
		this._setButtonBusy(modal, true);
		this._clearMeridianLocalState();
		try {
			const total = await this._resetMeridianStores();
			if (!this._alive()) return;
			this.dom.removeAttribute(BUSY_ATTR);
			this._setButtonBusy(modal, false);
			if (modal.getAttribute('data-ashlar-modal') === 'open') dispatch(modal, 'ashlar-modal:request-close', {});
			dispatch(this.dom, 'meridian-demo-reset:completed', { total });
			this._enqueueToast('success', message(modal.parentElement, 'reset-success-title'), message(modal.parentElement, 'reset-success-body', { count: total }));
		} catch (_) {
			if (!this._alive()) return;
			this.dom.removeAttribute(BUSY_ATTR);
			this._setButtonBusy(modal, false);
			this._enqueueToast('error', message(modal.parentElement, 'reset-error-title'), message(modal.parentElement, 'reset-error-body'));
		}
	};

	MeridianDemoReset.prototype.destroy = function () {
		if (this._ac.signal.aborted) return;
		this._ac.abort();
		this.dom.removeAttribute(BUSY_ATTR);
		delete this.dom[DOM_ATTRIBUTE];
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianDemoReset, 'meridian-demo-reset', { attributes: ATTRIBUTES });
})();
