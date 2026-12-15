/**
 * Meridian Operations — Demo Reset UI Coordinator (`data-meridian-demo-reset`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Problem it solves: Connects `#reset-demo-modal` to an isolated, Meridian-only reset
 *    (`request-bulk-delete` + `request-force-sync` exclusively on the 10 `meridian_*` stores in `this.dom`),
 *    purges only Meridian `ashlar-autosave:*:meridian-*` drafts and ID high-water marks, closes the modal,
 *    and displays a toast notification from the authored HTML dictionary.
 * 2. Why declarative HTML is not enough: Resetting 10 relational IndexedDB stores without touching
 *    other applications sharing `ashlar_data_store` on the same origin is a multi-store async workflow.
 * 3. Events listened to (on `this.dom`): `submit` (from `#reset-demo-modal form`), and during reset:
 *    `ashlar-data-store:synced`, `ashlar-data-store:ready`, and `ashlar-data-store:sync-error`.
 * 4. Commands and events dispatched (CQS): `ashlar-data-store:request-bulk-delete`,
 *    `ashlar-data-store:request-force-sync`, `ashlar-modal:request-close`, `ashlar-toast:enqueue`,
 *    and `meridian-demo-reset:completed`. Never calls global `clearAll()`.
 * 5. Strict boundaries: Does not parse JSON, has no knowledge of entity schemas, rollups, or presenters.
 *    Zero `document.*` calls, zero hardcoded UI text in JS.
 */
import { SEQ_STORAGE_KEY, isMeridianAutosaveKey } from '../models/persistence-model.js';

(function () {
	'use strict';

	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, dispatch } = window.Ashlar;

	const DOM_SELECTOR = 'data-meridian-demo-reset';
	const DOM_ATTRIBUTE = 'meridianDemoReset';
	const BUSY_ATTR = 'data-meridian-demo-reset-busy';

	const ATTRIBUTES = {
		'data-meridian-demo-reset': {
			type: 'marker',
			description: 'Mediates #reset-demo-modal confirmation, Meridian-scoped IndexedDB reset + force-sync, and toast feedback'
		},
		'data-meridian-demo-reset-busy': {
			prop: 'isBusy',
			type: 'boolean',
			description: 'Present while an isolated reset and api-connector re-fetch of Meridian stores is in progress'
		}
	};
	const ATTR_SPEC = attrSpec(ATTRIBUTES);

	function MeridianDemoReset(dom) {
		this.dom = dom;
		defineAttrs(this, dom, ATTR_SPEC);

		this._destroyed = false;
		this._listeners = [];

		this._on('submit', (e) => this._onSubmit(e));
	}

	MeridianDemoReset.prototype._alive = function () {
		return !this._destroyed && (!this.dom[DOM_ATTRIBUTE] || this.dom[DOM_ATTRIBUTE] === this);
	};

	MeridianDemoReset.prototype._on = function (name, handler) {
		const listener = (e) => {
			if (!this._alive()) return;
			if (e.target && typeof e.target.closest === 'function' && e.target.closest('[' + DOM_SELECTOR + ']') === this.dom) {
				handler(e);
			}
		};
		this.dom.addEventListener(name, listener);
		this._listeners.push([name, listener]);
	};

	MeridianDemoReset.prototype._dict = function (key, tokens) {
		const el = this.dom.querySelector('#meridian-data-dict [data-meridian-dict="' + key + '"]');
		if (!el) return '';
		let text = (el.textContent || '').trim();
		for (const [k, v] of Object.entries(tokens || {})) {
			text = text.split('{' + k + '}').join(v == null ? '' : String(v));
		}
		return text;
	};

	MeridianDemoReset.prototype._setButtonBusy = function (modal, busy) {
		const btn = modal && modal.querySelector('[type="submit"]');
		if (!btn) return;
		btn.disabled = busy;
		if (busy) btn.setAttribute('aria-busy', 'true');
		else btn.removeAttribute('aria-busy');
	};

	MeridianDemoReset.prototype._clearMeridianLocalState = function () {
		if (typeof window.localStorage === 'undefined') return;
		try {
			const keysToRemove = [];
			for (let i = 0; i < window.localStorage.length; i++) {
				const k = window.localStorage.key(i);
				if (k === SEQ_STORAGE_KEY || isMeridianAutosaveKey(k)) {
					keysToRemove.push(k);
				}
			}
			for (const k of keysToRemove) window.localStorage.removeItem(k);
		} catch (_) {}
	};

	MeridianDemoReset.prototype._resetMeridianStores = async function () {
		const storeEls = Array.from(this.dom.querySelectorAll('[data-ashlar-data-store]'));
		if (!storeEls.length) return 0;

		// 1. Purge records strictly inside Meridian's 10 `meridian_*` Object Stores via CQS
		await Promise.all(storeEls.map(async (storeEl) => {
			const store = storeEl.ashlarDataStore;
			if (!store) return;
			const { data } = await store.getAll({});
			if (data.length > 0) {
				dispatch(storeEl, 'ashlar-data-store:request-bulk-delete', {
					ids: data.map((rec) => rec.id)
				});
			}
		}));
		await Promise.all(storeEls.map((el) => el.ashlarDataStore?.settled));
		if (!this._alive()) return 0;

		// 2. Re-hydrate baseline seed records from `data/*.json` via native `api-connector`
		const pending = new Set(storeEls.map((el) => el.id).filter(Boolean));
		await new Promise((resolve, reject) => {
			if (pending.size === 0) { resolve(); return; }

			const cleanup = () => {
				this.dom.removeEventListener('ashlar-data-store:synced', onDone);
				this.dom.removeEventListener('ashlar-data-store:ready', onDone);
				this.dom.removeEventListener('ashlar-data-store:sync-error', onError);
			};

			const onDone = (ev) => {
				const d = (ev && ev.detail) || {};
				if (d.meta && d.meta.presenterRefresh) return;
				if (d.store && pending.has(d.store)) {
					pending.delete(d.store);
					if (pending.size === 0) {
						cleanup();
						resolve();
					}
				}
			};

			const onError = (ev) => {
				const d = (ev && ev.detail) || {};
				if (d.store && pending.has(d.store)) {
					cleanup();
					reject(new Error(d.error || 'Sync failed'));
				}
			};

			this.dom.addEventListener('ashlar-data-store:synced', onDone);
			this.dom.addEventListener('ashlar-data-store:ready', onDone);
			this.dom.addEventListener('ashlar-data-store:sync-error', onError);

			for (const storeEl of storeEls) {
				dispatch(storeEl, 'ashlar-data-store:request-force-sync', {});
			}
		});

		await Promise.all(storeEls.map((el) => el.ashlarDataStore?.settled));
		const counts = await Promise.all(storeEls.map((el) => el.ashlarDataStore ? el.ashlarDataStore.count() : 0));
		return counts.reduce((sum, n) => sum + n, 0);
	};

	MeridianDemoReset.prototype._enqueueToast = function (type, title, message) {
		if (!title && !message) return;
		const container = this.dom.querySelector('[data-ashlar-toast]');
		dispatch(this.dom, 'ashlar-toast:enqueue', {
			type,
			title,
			message,
			...(container ? { container } : {})
		});
	};

	MeridianDemoReset.prototype._onSubmit = function (e) {
		const form = e.target;
		const modal = form && typeof form.closest === 'function' ? form.closest('#reset-demo-modal') : null;
		if (!modal || !this.dom.contains(modal)) return;

		e.preventDefault();
		if (this.isBusy) return;
		this._executeReset(modal);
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

			if (modal && modal.getAttribute('data-ashlar-modal') === 'open') {
				dispatch(modal, 'ashlar-modal:request-close', {});
			}

			dispatch(this.dom, 'meridian-demo-reset:completed', { total });
			this._enqueueToast('success', this._dict('reset-success-title'), this._dict('reset-success-body', { count: total }));
		} catch (_) {
			if (!this._alive()) return;
			this.dom.removeAttribute(BUSY_ATTR);
			this._setButtonBusy(modal, false);
			this._enqueueToast('error', this._dict('reset-error-title'), this._dict('reset-error-body'));
		}
	};

	MeridianDemoReset.prototype.destroy = function () {
		if (this._destroyed) return;
		this._destroyed = true;
		for (const [name, listener] of this._listeners) {
			this.dom.removeEventListener(name, listener);
		}
		this._listeners = [];
		this.dom.removeAttribute(BUSY_ATTR);
		delete this.dom[DOM_ATTRIBUTE];
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianDemoReset, 'meridian-demo-reset', {
		attributes: ATTRIBUTES
	});
})();
