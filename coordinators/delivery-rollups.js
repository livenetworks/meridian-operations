/**
 * Meridian Operations — Project Delivery & Workforce Rollups Coordinator (`data-meridian-delivery-rollups`)
 *
 * §9.5 Architectural Contract (5 Mandatory Points):
 * 1. Проблем што го решава: Ги одржува оперативните ролупи во поддрвото за испорака:
 *    `tasks.is_overdue` -> `projects.tasks_count|completed_tasks_count|overdue_tasks_count|progress`
 *    и `employees.projects_count|active_tasks_count|completed_tasks_count|overdue_tasks_count|workload_level` (Сценарио E).
 * 2. Зошто не е доволен декларативен HTML: Прогресот на проектот се пресметува исклучиво од
 *    задачите (нема рачно поле), а оптоварувањето на вработените зависи од активните (`!= Completed`) задачи.
 * 3. Настани што ги слуша (само во `#meridian-delivery-domain` `this.dom`):
 *    `ashlar-data-store:created`, `ashlar-data-store:updated`, `ashlar-data-store:deleted`.
 * 4. Команди и настани што ги испраќа (CQS): `ashlar-data-coordinator:request-update` само за
 *    записи со променети изведени полиња (идемпотентно).
 * 5. Строги граници: Оперира исклучиво врз `employees`, `projects` и `tasks` во сопственото
 *    `this.dom` поддрво. Нула `document.*` селектори/слушатели, нула UI рендерирање.
 */
(function () {
	'use strict';

	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, createBatcher, dispatch } = window.Ashlar;

	const DOM_SELECTOR = 'data-meridian-delivery-rollups';
	const DOM_ATTRIBUTE = 'meridianDeliveryRollups';

	const ATTRIBUTES = {
		'data-meridian-delivery-rollups': {
			type: 'marker',
			description: 'Reconciles task overdue flags, project completion progress, and employee workload levels'
		}
	};
	const ATTR_SPEC = attrSpec(ATTRIBUTES);

	function computeWorkloadLevel(activeTasksCount) {
		const count = Math.max(0, Math.trunc(Number(activeTasksCount) || 0));
		if (count === 0) return 'Idle';
		if (count <= 3) return 'Balanced';
		if (count <= 6) return 'High';
		return 'Overloaded';
	}

	function MeridianDeliveryRollups(dom) {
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

	Object.defineProperty(MeridianDeliveryRollups.prototype, 'settled', {
		get: function () {
			return this._waitSettled();
		}
	});

	MeridianDeliveryRollups.prototype._alive = function () {
		return !this._destroyed && (!this.dom[DOM_ATTRIBUTE] || this.dom[DOM_ATTRIBUTE] === this);
	};

	MeridianDeliveryRollups.prototype._isResetting = function () {
		return Boolean(this.dom.closest('[data-meridian-demo-reset-busy]'));
	};

	MeridianDeliveryRollups.prototype._on = function (name, handler, useCapture) {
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

	MeridianDeliveryRollups.prototype._track = function () {
		let resolveFn;
		const p = new Promise((r) => { resolveFn = r; });
		p._resolve = resolveFn;
		this._inflight.push(p);
	};

	MeridianDeliveryRollups.prototype._ack = function () {
		if (this._inflight.length) this._inflight.shift()._resolve();
	};

	MeridianDeliveryRollups.prototype._onChange = function (e) {
		if (this._isResetting()) return;
		const rec = e && e.detail && e.detail.record;
		if (rec && String(rec.id).startsWith('_temp_')) return;
		this._pending = true;
		this._schedule();
	};

	MeridianDeliveryRollups.prototype._drain = async function () {
		while (this._inflight.length) await Promise.all(this._inflight.slice());
		const stores = [];
		for (const el of this.dom.querySelectorAll('[data-ashlar-data-store]')) {
			if (el.ashlarDataStore && el.ashlarDataStore.settled) stores.push(el.ashlarDataStore.settled);
		}
		if (stores.length) await Promise.all(stores);
	};

	MeridianDeliveryRollups.prototype._enqueue = function () {
		const run = async () => {
			this._pending = false;
			if (!this._alive() || this._isResetting()) return;
			await this._drain();
			if (!this._alive() || this._isResetting()) return;

			const empStore = this.dom.querySelector('#employees')?.ashlarDataStore;
			const prjStore = this.dom.querySelector('#projects')?.ashlarDataStore;
			const tskStore = this.dom.querySelector('#tasks')?.ashlarDataStore;
			if (!empStore || !prjStore || !tskStore) return;

			const [empRes, prjRes, tskRes] = await Promise.all([
				empStore.getAll({}),
				prjStore.getAll({}),
				tskStore.getAll({})
			]);
			if (!this._alive()) return;

			const today = new Date().toISOString().slice(0, 10);
			const tskCoord = this.dom.querySelector('[data-ashlar-data-coordinator="tasks"]');
			const prjCoord = this.dom.querySelector('[data-ashlar-data-coordinator="projects"]');
			const empCoord = this.dom.querySelector('[data-ashlar-data-coordinator="employees"]');

			const tasksByProject = new Map();
			const tasksByAssignee = new Map();

			for (const tsk of tskRes.data) {
				if (String(tsk.id).startsWith('_temp_')) continue;
				const is_overdue = Boolean(tsk.status !== 'Completed' && tsk.due_date && tsk.due_date < today);
				if (tsk.is_overdue !== is_overdue && tskCoord) {
					dispatch(tskCoord, 'ashlar-data-coordinator:request-update', { id: tsk.id, data: { is_overdue } });
				}
				const effective = { ...tsk, is_overdue };
				const pList = tasksByProject.get(tsk.project_id) || [];
				pList.push(effective);
				tasksByProject.set(tsk.project_id, pList);

				if (tsk.assignee_id) {
					const aList = tasksByAssignee.get(tsk.assignee_id) || [];
					aList.push(effective);
					tasksByAssignee.set(tsk.assignee_id, aList);
				}
			}

			const cleanProjects = prjRes.data.filter((p) => !String(p.id).startsWith('_temp_'));
			for (const prj of cleanProjects) {
				const pTasks = tasksByProject.get(prj.id) || [];
				const tasks_count = pTasks.length;
				const completed_tasks_count = pTasks.filter((t) => t.status === 'Completed').length;
				const overdue_tasks_count = pTasks.filter((t) => t.is_overdue).length;
				const progress = tasks_count === 0 ? 0 : Math.round((completed_tasks_count / tasks_count) * 100);

				if (
					prj.tasks_count !== tasks_count ||
					prj.completed_tasks_count !== completed_tasks_count ||
					prj.overdue_tasks_count !== overdue_tasks_count ||
					prj.progress !== progress
				) {
					if (prjCoord) {
						dispatch(prjCoord, 'ashlar-data-coordinator:request-update', {
							id: prj.id,
							data: { tasks_count, completed_tasks_count, overdue_tasks_count, progress }
						});
					}
				}
			}

			for (const emp of empRes.data) {
				if (String(emp.id).startsWith('_temp_')) continue;
				const eTasks = tasksByAssignee.get(emp.id) || [];
				const active_tasks_count = eTasks.filter((t) => t.status !== 'Completed').length;
				const completed_tasks_count = eTasks.filter((t) => t.status === 'Completed').length;
				const overdue_tasks_count = eTasks.filter((t) => t.is_overdue).length;

				const projSet = new Set();
				for (const prj of cleanProjects) {
					if (prj.manager_id === emp.id) projSet.add(prj.id);
				}
				for (const tsk of eTasks) {
					if (tsk.project_id) projSet.add(tsk.project_id);
				}

				const projects_count = projSet.size;
				const workload_level = computeWorkloadLevel(active_tasks_count);

				if (
					emp.projects_count !== projects_count ||
					emp.active_tasks_count !== active_tasks_count ||
					emp.completed_tasks_count !== completed_tasks_count ||
					emp.overdue_tasks_count !== overdue_tasks_count ||
					emp.workload_level !== workload_level
				) {
					if (empCoord) {
						dispatch(empCoord, 'ashlar-data-coordinator:request-update', {
							id: emp.id,
							data: { projects_count, active_tasks_count, completed_tasks_count, overdue_tasks_count, workload_level }
						});
					}
				}
			}

			await this._drain();
		};
		this._chain = this._chain.then(run, run);
	};

	MeridianDeliveryRollups.prototype._waitSettled = async function () {
		let guard = 0;
		do {
			if (this._pending) await new Promise((r) => queueMicrotask(r));
			await this._drain();
			await this._chain;
			guard++;
		} while ((this._pending || this._inflight.length > 0) && guard < 10);
		await this._drain();
	};

	MeridianDeliveryRollups.prototype.destroy = function () {
		if (this._destroyed) return;
		this._destroyed = true;
		for (const [name, listener, cap] of this._listeners) {
			this.dom.removeEventListener(name, listener, cap);
		}
		this._listeners = [];
		while (this._inflight.length) this._inflight.shift()._resolve();
		delete this.dom[DOM_ATTRIBUTE];
	};

	registerComponent(DOM_SELECTOR, DOM_ATTRIBUTE, MeridianDeliveryRollups, 'meridian-delivery-rollups', {
		attributes: ATTRIBUTES
	});
})();
