/**
 * Meridian Operations — Demo Reset UI Coordinator (`data-meridian-demo-reset`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Проблем што го решава: Го поврзува потврдниот модал `#reset-demo-modal` со нативниот Ashlar
 *    sync механизам (`clearAll()` + `ashlar-data-store:request-force-sync` кон `api-connector`),
 *    ги чисти `autosave` драфтовите, го затвора модалот и прикажува тост порака од HTML речникот.
 * 2. Зошто не е доволен декларативен HTML: Бришењето на целата IndexedDB база и повторното
 *    вчитување на 10-те `.json` ентитети преку `api-connector` е високо-ризична асинхрона операција.
 * 3. Настани што ги слуша (на `this.dom`): `submit` (од `#reset-demo-modal form`), и привремено
 *    за време на ресет: `ashlar-data-store:ready` и `ashlar-data-store:sync-error`.
 * 4. Команди и настани што ги испраќа (CQS): `ashlar-data-store:request-force-sync`,
 *    `ashlar-modal:request-close`, `ashlar-toast:enqueue`, `meridian-demo-reset:completed`.
 * 5. Строги граници: Не парсира JSON, не знае за шемите на ентитетите, ролупите или presenters.
 *    Нула `document.*` повици, нула хардкодиран UI текст во JS.
 */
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
			description: 'Mediates #reset-demo-modal confirmation, IndexedDB clearAll + api-connector force-sync, and toast feedback'
		},
		'data-meridian-demo-reset-busy': {
			prop: 'isBusy',
			type: 'boolean',
			description: 'Present while an atomic IndexedDB clear and api-connector re-fetch is in progress'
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

	MeridianDemoReset.prototype._clearAutosaveDrafts = function () {
		if (typeof window.localStorage === 'undefined') return;
		try {
			const keys = [];
			for (let i = 0; i < window.localStorage.length; i++) {
				const k = window.localStorage.key(i);
				if (k && ((k.includes('meridian-') && k.includes('form')) || k.startsWith('ashlar:autosave:'))) {
					keys.push(k);
				}
			}
			for (const k of keys) window.localStorage.removeItem(k);
		} catch (_) {}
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
		this._clearAutosaveDrafts();

		try {
			if (window.Ashlar.ashlarDataStore && typeof window.Ashlar.ashlarDataStore.clearAll === 'function') {
				await window.Ashlar.ashlarDataStore.clearAll();
			}
			if (!this._alive()) return;

			const storeEls = Array.from(this.dom.querySelectorAll('[data-ashlar-data-store]'));
			const pending = new Set(storeEls.map((el) => el.id).filter(Boolean));
			let total = 0;

			await new Promise((resolve, reject) => {
				if (pending.size === 0) { resolve(); return; }

				const cleanup = () => {
					this.dom.removeEventListener('ashlar-data-store:ready', onReady);
					this.dom.removeEventListener('ashlar-data-store:sync-error', onError);
				};

				const onReady = (ev) => {
					const d = (ev && ev.detail) || {};
					if (d.store && pending.has(d.store)) {
						pending.delete(d.store);
						total += Number(d.count) || 0;
						if (pending.size === 0) {
							cleanup();
							resolve();
						}
					}
				};

				const onError = (ev) => {
					cleanup();
					reject(new Error((ev && ev.detail && ev.detail.error) || 'Sync failed'));
				};

				this.dom.addEventListener('ashlar-data-store:ready', onReady);
				this.dom.addEventListener('ashlar-data-store:sync-error', onError);

				for (const storeEl of storeEls) {
					dispatch(storeEl, 'ashlar-data-store:request-force-sync', {});
				}
			});

			if (!this._alive()) return;
			this.dom.removeAttribute(BUSY_ATTR);
			this._setButtonBusy(modal, false);

			if (modal && modal.getAttribute('data-ashlar-modal') === 'open') {
				dispatch(modal, 'ashlar-modal:request-close', {});
			}

			dispatch(this.dom, 'meridian-demo-reset:completed', { total });

			const title = this._dict('reset-success-title');
			const message = this._dict('reset-success-body', { count: total });
			const container = this.dom.querySelector('[data-ashlar-toast]');
			if (title || message) {
				dispatch(this.dom, 'ashlar-toast:enqueue', {
					type: 'success',
					title,
					message,
					...(container ? { container } : {})
				});
			}
		} catch (_) {
			if (!this._alive()) return;
			this.dom.removeAttribute(BUSY_ATTR);
			this._setButtonBusy(modal, false);

			const title = this._dict('reset-error-title');
			const message = this._dict('reset-error-body');
			const container = this.dom.querySelector('[data-ashlar-toast]');
			if (title || message) {
				dispatch(this.dom, 'ashlar-toast:enqueue', {
					type: 'error',
					title,
					message,
					...(container ? { container } : {})
				});
			}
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
