/**
 * Meridian Operations — Commercial & Ledger Rollups Coordinator (`data-meridian-ledger-rollups`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Проблем што го решава: Ги одржува финансиските и сметководствените ролупи во комерцијалното
 *    поддрво (`order_items.line_total` -> `orders.items_count|subtotal|tax|total|paid_amount|refunded_amount|outstanding_amount|payment_status`
 *    -> `customers.orders_count|active_orders_count|total_ordered|total_paid|open_receivables`) за Сценарија B и D.
 * 2. Зошто не е доволен декларативен HTML: Вкупните износи, ДДВ (18%), наплатените средства
 *    (само `Completed` плаќања) и отворените побарувања (исклучувајќи `Cancelled` нарачки) мора
 *    да се перзистирани во IndexedDB за сортирање, филтрирање, Dashboard и Reports.
 * 3. Настани што ги слуша (само во `#meridian-ledger-domain` `this.dom`):
 *    `ashlar-data-store:created`, `ashlar-data-store:updated`, `ashlar-data-store:deleted`.
 * 4. Команди и настани што ги испраќа (CQS): `ashlar-data-coordinator:request-update` само за
 *    записи со променети изведени бројки (идемпотентно).
 * 5. Строги граници: Оперира исклучиво врз `customers`, `orders`, `order_items` и `payments` во
 *    сопственото `this.dom` поддрво. Нула `document.*` селектори/слушатели, нула UI рендерирање.
 */
(function () {
	'use strict';

	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, createBatcher, dispatch } = window.Ashlar;

	const DOM_SELECTOR = 'data-meridian-ledger-rollups';
	const DOM_ATTRIBUTE = 'meridianLedgerRollups';

	const ATTRIBUTES = {
		'data-meridian-ledger-rollups': {
			type: 'marker',
			description: 'Reconciles line totals, order financials, payment balances, and customer receivables'
		}
	};
	const ATTR_SPEC = attrSpec(ATTRIBUTES);

	function round2(value) {
		const n = Number(value);
		return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : 0;
	}

	function computeLineTotal(quantity, unitPrice, discountPct) {
		const qty = Math.max(0, Number(quantity) || 0);
		const price = Math.max(0, Number(unitPrice) || 0);
		const disc = Math.min(100, Math.max(0, Number(discountPct) || 0));
		return round2(qty * price * (1 - disc / 100));
	}

	function MeridianLedgerRollups(dom) {
		this.dom = dom;
		defineAttrs(this, dom, ATTR_SPEC);

		this._destroyed = false;
		this._listeners = [];
		this._pending = false;
		this._chain = Promise.resolve();
		this._inflight = [];

		this._schedule = createBatcher(() => {
			if (this._alive()) this._enqueue();
		});

		this._on('ashlar-data-coordinator:request-update', () => this._track(), true);
		this._on('ashlar-data-store:created', (e) => this._onChange(e));
		this._on('ashlar-data-store:updated', (e) => { this._ack(); this._onChange(e); });
		this._on('ashlar-data-store:deleted', (e) => this._onChange(e));
		this._on('ashlar-data-store:mutation-error', () => this._ack());
	}

	Object.defineProperty(MeridianLedgerRollups.prototype, 'settled', {
		get: function () {
			return this._waitSettled();
		}
	});

	MeridianLedgerRollups.prototype._alive = function () {
		return !this._destroyed && (!this.dom[DOM_ATTRIBUTE] || this.dom[DOM_ATTRIBUTE] === this);
	};

	MeridianLedgerRollups.prototype._isResetting = function () {
		return Boolean(this.dom.closest('[data-meridian-demo-reset-busy]'));
	};

	MeridianLedgerRollups.prototype._on = function (name, handler, useCapture) {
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

	MeridianLedgerRollups.prototype._track = function () {
		let resolveFn;
		const p = new Promise((r) => { resolveFn = r; });
		p._resolve = resolveFn;
		this._inflight.push(p);
	};

	MeridianLedgerRollups.prototype._ack = function () {
		if (this._inflight.length) this._inflight.shift()._resolve();
	};

	MeridianLedgerRollups.prototype._onChange = function (e) {
		if (this._isResetting()) return;
		const rec = e && e.detail && e.detail.record;
		if (rec && String(rec.id).startsWith('_temp_')) return;
		this._pending = true;
		this._schedule();
	};

	MeridianLedgerRollups.prototype._drain = async function () {
		while (this._inflight.length) await Promise.all(this._inflight.slice());
		const stores = [];
		for (const el of this.dom.querySelectorAll('[data-ashlar-data-store]')) {
			if (el.ashlarDataStore && el.ashlarDataStore.settled) stores.push(el.ashlarDataStore.settled);
		}
		if (stores.length) await Promise.all(stores);
	};

	MeridianLedgerRollups.prototype._enqueue = function () {
		const run = async () => {
			this._pending = false;
			if (!this._alive() || this._isResetting()) return;
			await this._drain();
			if (!this._alive() || this._isResetting()) return;

			const cusStore = this.dom.querySelector('#customers')?.ashlarDataStore;
			const ordStore = this.dom.querySelector('#orders')?.ashlarDataStore;
			const itmStore = this.dom.querySelector('#order_items')?.ashlarDataStore;
			const payStore = this.dom.querySelector('#payments')?.ashlarDataStore;
			if (!cusStore || !ordStore || !itmStore || !payStore) return;

			const [cusRes, ordRes, itmRes, payRes] = await Promise.all([
				cusStore.getAll({}),
				ordStore.getAll({}),
				itmStore.getAll({}),
				payStore.getAll({})
			]);
			if (!this._alive()) return;

			const itmCoord = this.dom.querySelector('[data-ashlar-data-coordinator="order_items"]');
			const ordCoord = this.dom.querySelector('[data-ashlar-data-coordinator="orders"]');
			const cusCoord = this.dom.querySelector('[data-ashlar-data-coordinator="customers"]');

			const itemsByOrder = new Map();
			for (const item of itmRes.data) {
				if (String(item.id).startsWith('_temp_')) continue;
				const line_total = computeLineTotal(item.quantity, item.unit_price, item.discount_pct);
				if (item.line_total !== line_total && itmCoord) {
					dispatch(itmCoord, 'ashlar-data-coordinator:request-update', { id: item.id, data: { line_total } });
				}
				const arr = itemsByOrder.get(item.order_id) || [];
				arr.push({ ...item, line_total });
				itemsByOrder.set(item.order_id, arr);
			}

			const paysByOrder = new Map();
			for (const pay of payRes.data) {
				if (String(pay.id).startsWith('_temp_')) continue;
				const arr = paysByOrder.get(pay.order_id) || [];
				arr.push(pay);
				paysByOrder.set(pay.order_id, arr);
			}

			const ordersByCustomer = new Map();
			for (const ord of ordRes.data) {
				if (String(ord.id).startsWith('_temp_')) continue;
				const items = itemsByOrder.get(ord.id) || [];
				const pays = paysByOrder.get(ord.id) || [];

				const items_count = items.length;
				const subtotal = round2(items.reduce((s, i) => s + (Number(i.line_total) || 0), 0));
				const tax = round2(subtotal * 0.18);
				const total = round2(subtotal + tax);
				const paid_amount = round2(pays.filter((p) => p.status === 'Completed').reduce((s, p) => s + (Number(p.amount) || 0), 0));
				const refunded_amount = round2(pays.filter((p) => p.status === 'Refunded').reduce((s, p) => s + (Number(p.amount) || 0), 0));
				const outstanding_amount = ord.status === 'Cancelled' ? 0 : round2(Math.max(0, total - paid_amount));
				const payment_status = paid_amount <= 0 ? 'Unpaid' : (paid_amount >= total && total > 0 ? 'Paid' : 'Partial');

				if (
					ord.items_count !== items_count ||
					ord.subtotal !== subtotal ||
					ord.tax !== tax ||
					ord.total !== total ||
					ord.paid_amount !== paid_amount ||
					ord.refunded_amount !== refunded_amount ||
					ord.outstanding_amount !== outstanding_amount ||
					ord.payment_status !== payment_status
				) {
					if (ordCoord) {
						dispatch(ordCoord, 'ashlar-data-coordinator:request-update', {
							id: ord.id,
							data: { items_count, subtotal, tax, total, paid_amount, refunded_amount, outstanding_amount, payment_status }
						});
					}
				}

				const arr = ordersByCustomer.get(ord.customer_id) || [];
				arr.push({ ...ord, total, paid_amount, outstanding_amount });
				ordersByCustomer.set(ord.customer_id, arr);
			}

			for (const cus of cusRes.data) {
				if (String(cus.id).startsWith('_temp_')) continue;
				const cusOrders = ordersByCustomer.get(cus.id) || [];
				const active = cusOrders.filter((o) => o.status !== 'Cancelled');
				const orders_count = cusOrders.length;
				const active_orders_count = active.length;
				const total_ordered = round2(active.reduce((s, o) => s + o.total, 0));
				const total_paid = round2(active.reduce((s, o) => s + o.paid_amount, 0));
				const open_receivables = round2(active.reduce((s, o) => s + o.outstanding_amount, 0));

				if (
					cus.orders_count !== orders_count ||
					cus.active_orders_count !== active_orders_count ||
					cus.total_ordered !== total_ordered ||
					cus.total_paid !== total_paid ||
					cus.open_receivables !== open_receivables
				) {
					if (cusCoord) {
						dispatch(cusCoord, 'ashlar-data-coordinator:request-update', {
							id: cus.id,
							data: { orders_count, active_orders_count, total_ordered, total_paid, open_receivables }
						});
					}
				}
			}

			await this._drain();
		};
		this._chain = this._chain.then(run, run);
	};

	MeridianLedgerRollups.prototype._waitSettled = async function () {
		let guard = 0;
		do {
			if (this._pending) await new Promise((r) => queueMicrotask(r));
			await this._drain();
			await this._chain;
			guard++;
		} while ((this._pending || this._inflight.length > 0) && guard < 10);
		await this._drain();
	};

	MeridianLedgerRollups.prototype.destroy = function () {
		if (this._destroyed) return;
		this._destroyed = true;
		for (const [name, listener, cap] of this._listeners) {
			this.dom.removeEventListener(name, listener, cap);
		}
		this._listeners = [];
		while (this._inflight.length) this._inflight.shift()._resolve();
		delete this.dom[DOM_ATTRIBUTE];
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianLedgerRollups, 'meridian-ledger-rollups', {
		attributes: ATTRIBUTES
	});
})();
