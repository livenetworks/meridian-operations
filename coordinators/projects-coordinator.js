/**
 * Meridian Operations — Projects & Tasks UI Coordinator (`data-meridian-projects`)
 * §9.5: 1) Route scoping, `#project-team` serving, unified CQS form submit bridge, dual modal fill,
 * date/FK/budget validation, quick status changes, dynamic filter sync, delete nav & toasts for `/projects` & `/projects/:id`.
 * 2) Native Ashlar owns table, list, search, filter, sort, tabs, options, modal, form, validate, autosave, confirm & store writes.
 * 3) Listens on `this.dom` (+ `defaultView` `hashchange`) for query, filter, modal, autosave, validate, submit, change, click, row-action, store & nav events.
 * 4) Dispatches CQS `request-create|update|delete`, `ashlar-table:set-data`, validate errors, modal close & toasts; calls `ashlarFill`/`fill`.
 * 5) Pure rules live in `models/delivery-model.js`; zero `document.*`, `createElement`/`innerHTML`, UI text in JS, or direct store writes.
 */
import { message } from '../models/messages.js';
import { buildProjectTeamRoster, validateProjectDraft, validateTaskDraft } from '../models/delivery-model.js';
import {
	isTempId, todayIso, getRelations, getStore, awaitDataReady,
	clearSelects, setSelectValue, preserveNewDraft, fillTableRows,
	captureBootFilter, reconcileHashedFilter, registerFilterSeed,
	bindModalLifecycle, closeCommittedModal, resetCoordinatorQuery, reissueScopedRequests
} from './_ui-helpers.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, dispatch, ashlarFill, serializeForm, resolveFormMethod, hashGet } = window.Ashlar;
	const MODALS = {
		'project-modal': { formId: 'project-form', store: 'meridian_projects', scope: 'projects', prefix: 'project' },
		'task-modal': { formId: 'task-form', store: 'meridian_tasks', scope: 'tasks', prefix: 'task' }
	};
	const BY_SCOPE = Object.fromEntries(Object.entries(MODALS).map(([id, cfg]) => [cfg.scope, { ...cfg, modalId: id }]));
	const BY_STORE = Object.fromEntries(Object.values(BY_SCOPE).map((cfg) => [cfg.store, cfg]));
	const FILTERS = {
		customers: { sel: '#project-customer-filter', hashKey: 'projects-customer', fk: 'customer_id', valKey: 'id', labelKey: 'company_name', tpl: 'project-customer-option', entity: 'customers' },
		assignees: { sel: '#project-task-assignee-filter', hashKey: 'project-tasks-assignee', fk: 'assignee_id', valKey: 'id', labelKey: 'full_name', tpl: 'project-task-assignee-option', entity: 'employees' }
	};
	const bootFilters = {
		customers: captureBootFilter((p) => p === '/projects', FILTERS.customers.hashKey),
		assignees: captureBootFilter((p) => p.startsWith('/projects/'), FILTERS.assignees.hashKey)
	};
	const TOAST_MAP = { 'project:customer_missing': ['project', 'customer-missing'], 'project:manager_missing': ['project', 'manager-missing'], 'project:budget_negative': ['project', 'budget'], 'project:due_before_start': ['project', 'dates'], 'task:project_missing': ['task', 'project-missing'], 'task:assignee_missing': ['task', 'assignee-missing'], 'task:due_before_start': ['task', 'dates'] };
	const CUSTOM_ERRORS = {
		'project-form': [['customer_id', 'customer_missing'], ['manager_id', 'manager_missing'], ['budget', 'budget_negative'], ['due_date', 'due_before_start']],
		'task-form': [['project_id', 'project_missing'], ['assignee_id', 'assignee_missing'], ['due_date', 'due_before_start']]
	};
	const FIELD_CLEAR = { 'project-customer-id': 'customer_missing', 'project-manager-id': 'manager_missing', 'project-budget': 'budget_negative', 'task-project-id': 'project_missing', 'task-assignee-id': 'assignee_missing' };
	const MAIN_ATTRS = { 'data-meridian-projects': { type: 'marker', description: 'Coordinates Projects and Tasks routes, modals, CQS submit bridge and toasts' } };
	const isTeamStore = (s) => s === 'meridian_projects' || s === 'meridian_tasks' || s === 'meridian_employees';

	function MeridianProjects(dom) {
		this.dom = dom; defineAttrs(this, dom, attrSpec(MAIN_ATTRS));
		this._modalVer = Object.create(null); this._filterVer = { customers: 0, assignees: 0 };
		this._saving = { projects: null, tasks: null }; this._toastKind = null;
		this._pendingDeletes = { projects: new Set(), tasks: new Set() }; this._navigateAfterDelete = false; this._ac = new AbortController();
		const { signal } = this._ac, win = dom.ownerDocument.defaultView;
		const on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });
		const clearErr = (el, error) => el && dispatch(el, 'ashlar-validate:clear-custom', { error });
		const clearFieldErrors = (el) => {
			if (FIELD_CLEAR[el?.id]) clearErr(el, FIELD_CLEAR[el.id]);
			if (/^project-(start|due)-date$/.test(el?.id)) clearErr(dom.querySelector('#project-due-date'), 'due_before_start');
			if (/^task-(start|due)-date$/.test(el?.id)) clearErr(dom.querySelector('#task-due-date'), 'due_before_start');
		};
		const refreshLinked = (store) => {
			if (isTeamStore(store)) this._refreshProjectTeam();
			if (store === 'meridian_customers') this._refreshFilter('customers');
			if (store === 'meridian_employees') this._refreshFilter('assignees');
		};
		const onStoreSync = (d, isCreate) => {
			if (!d || isTempId(d.record?.id)) return;
			if (BY_STORE[d.store]) this._onCommitted(BY_STORE[d.store].scope, isCreate);
			refreshLinked(d.store);
		};
		const rollbackSave = (scope) => { const s = this._saving[scope]; this._saving[scope] = null; if (s?.selectEl?.isConnected && s.prevStatus != null) s.selectEl.value = s.prevStatus; };
		const requestDelete = (scope, id, nav) => { if (!id || this._pendingDeletes[scope].has(id)) return; this._pendingDeletes[scope].add(id); if (nav) this._navigateAfterDelete = true; dispatch(dom.querySelector('#' + scope), 'ashlar-data-coordinator:request-delete', { id }); };
		const refreshAll = () => { this._refreshProjectTeam(); this._refreshFilter('customers'); this._refreshFilter('assignees'); };
		const modalFor = bindModalLifecycle(dom, signal, MODALS, (modal) => this._populateModal(modal));

		// Protect #project-tasks scope: never allow a coordinator-level project_id filter on #tasks.
		on('ashlar-filter:change', (e) => {
			if ((e.detail?.targetId === 'tasks' || e.target?.getAttribute?.('data-ashlar-filter') === 'tasks') && e.detail?.key === 'project_id') { e.preventDefault(); e.stopImmediatePropagation(); }
		}, true);
		for (const ev of ['ashlar-list:request-data', 'ashlar-table:request-data']) on(ev, (e) => this._scopeQuery(e), true);
		on('ashlar-table:rows-rendered', (e) => {
			if (!['projects-table', 'project-tasks', 'project-team'].includes(e.target.id)) return;
			fillTableRows(e.target, e.target.id === 'project-tasks' ? (tr, rec) => {
				const sel = tr.querySelector('[data-meridian-task-status]'); if (sel && rec.status) sel.value = rec.status;
			} : null);
		});
		on('ashlar-list:rendered', (e) => {
			if (e.target.id !== 'project-detail') return;
			const item = e.target.querySelector('[data-ashlar-item]'), sel = item?.querySelector('[data-meridian-project-status]');
			if (sel && item?._ashlarRecord?.status) sel.value = item._ashlarRecord.status;
			this._refreshFilter('assignees'); this._refreshProjectTeam();
		});
		on('ashlar-modal:close', (e) => { const s = MODALS[e.target.id]?.scope; if (s && this._saving[s]?.mode === 'form') this._saving[s] = null; });
		on('input', (e) => clearFieldErrors(e.target));
		on('change', (e) => {
			const el = e.target;
			if (el?.matches?.('[data-meridian-project-status]')) return this._quickStatus('projects', el.getAttribute('data-meridian-project-status'), el.value, el);
			if (el?.matches?.('[data-meridian-task-status]')) return this._quickStatus('tasks', el.getAttribute('data-meridian-task-status'), el.value, el);
			clearFieldErrors(el);
		});
		on('ashlar-validate:request-validate', (e) => { if (modalFor(e.target)) this._validate(e.target); }, true);
		on('submit', (e) => {
			const modalId = modalFor(e.target), rel = getRelations(dom); if (!modalId) return;
			const ok = modalId === 'project-modal' ? (rel?.isLoaded('projects') && rel.isLoaded('customers') && rel.isLoaded('employees')) : (rel?.isLoaded('tasks') && rel.isLoaded('projects') && rel.isLoaded('employees'));
			if (!ok) { e.preventDefault(); this._toast(MODALS[modalId].prefix, 'error', 'error'); }
		}, true);
		on('submit', (e) => this._onSubmit(e, modalFor(e.target)));
		on('ashlar-table:row-action', (e) => {
			const scope = e.detail?.action === 'delete' && e.detail.id && (e.target.id === 'projects-table' ? 'projects' : (e.target.id === 'project-tasks' ? 'tasks' : null));
			if (scope) requestDelete(scope, e.detail.id, false);
		});
		on('click', (e) => { const id = e.target.closest?.('[data-meridian-project-delete]')?.getAttribute('data-meridian-project-delete'); if (id) requestDelete('projects', id, true); });
		on('ashlar-data-store:created', ({ detail: d }) => onStoreSync(d, true));
		on('ashlar-data-store:updated', ({ detail: d }) => onStoreSync(d, isTempId(d?.previous?.id)));
		on('ashlar-data-store:deleted', ({ detail: d }) => {
			refreshLinked(d?.store);
			const cfg = d && BY_STORE[d.store]; if (!cfg || !this._pendingDeletes[cfg.scope].delete(d.id)) return;
			this._toast(cfg.prefix, 'deleted', 'success');
			if (cfg.scope === 'projects' && this._navigateAfterDelete) { this._navigateAfterDelete = false; window.Ashlar.router?.navigate?.('/projects'); }
		});
		on('ashlar-data-store:mutation-error', ({ detail: d }) => {
			const cfg = d && BY_STORE[d.store]; if (!cfg) return;
			const isWrite = d.action === 'create' || d.action === 'update', isDel = d.action === 'delete' || d.action === 'bulk-delete';
			if (isWrite && this._saving[cfg.scope]) { rollbackSave(cfg.scope); this._toast(cfg.prefix, 'error', 'error'); }
			else if (isDel && this._pendingDeletes[cfg.scope].size) { this._pendingDeletes[cfg.scope].clear(); this._navigateAfterDelete = false; this._toast(cfg.prefix, 'error', 'error'); }
		});
		on('meridian-projects:delete-rejected', ({ detail }) => {
			if (!detail?.ids?.some((id) => this._pendingDeletes.projects.delete(id))) return;
			this._navigateAfterDelete = false;
			this._toast('project', detail.reason === 'linked' ? 'blocked' : 'error', detail.reason === 'linked' ? 'warn' : 'error');
		});
		for (const [scope, evt] of [['projects', 'meridian-projects:date-rejected'], ['tasks', 'meridian-tasks:date-rejected']]) on(evt, ({ detail }) => {
			rollbackSave(scope);
			this._toast(BY_SCOPE[scope].prefix, detail?.reason === 'due_before_start' ? 'dates' : 'error', detail?.reason === 'due_before_start' ? 'warn' : 'error');
		});
		on('meridian-data:ready', refreshAll); on('meridian-demo-reset:completed', refreshAll);
		on('meridian-projects:directory-ready', () => this._refreshFilter('customers'));
		on('meridian-projects:tasks-panel-ready', () => this._refreshFilter('assignees'));
		on('ashlar-router:before-navigate', (e) => {
			if (dom.querySelector('#projects-directory') && e.detail?.to !== '/projects') resetCoordinatorQuery(dom, 'projects');
			if (dom.querySelector('#project-detail') && e.detail?.to !== win.location.pathname) resetCoordinatorQuery(dom, 'tasks');
		});

		for (const modal of dom.querySelectorAll('#project-modal[open], #task-modal[open]')) this._populateModal(modal);
		reissueScopedRequests(dom, '#project-detail, [data-meridian-project-related]');
		for (const k of ['customers', 'assignees']) if (dom.querySelector(FILTERS[k].sel)) this._refreshFilter(k);
	}

	MeridianProjects.prototype._toast = function (prefix, kind, type) {
		const root = this.dom.querySelector('#project-dict');
		if (root) dispatch(this.dom.ownerDocument.defaultView, 'ashlar-toast:enqueue', { type, title: message(root, `${prefix}-${kind}-title`), message: message(root, `${prefix}-${kind}-message`) });
	};
	MeridianProjects.prototype._onSubmit = function (e, modalId) {
		if (!modalId) return;
		const form = e.target, cfg = MODALS[modalId];
		if (e.defaultPrevented) {
			if (this._toastKind) { this._toast(this._toastKind[0], this._toastKind[1], 'warn'); this._toastKind = null; }
			return preserveNewDraft(form, Boolean(hashGet(modalId) || form.elements.id.value));
		}
		// Route valid submits through ashlar-data-coordinator:request-* so relations-coordinator guards & completed_at run uniformly.
		e.preventDefault(); if (this._saving[cfg.scope]) return; this._saving[cfg.scope] = { mode: 'form' };
		const raw = serializeForm(form), method = resolveFormMethod(form), { id, expected_version } = raw, action = form.getAttribute('action') || '';
		delete raw.id; delete raw._method; delete raw._token; delete raw.expected_version;
		dispatch(this.dom.querySelector('#' + cfg.scope), method === 'POST' ? 'ashlar-data-coordinator:request-create' : 'ashlar-data-coordinator:request-update', method === 'POST' ? { data: raw, action } : { id, data: raw, expected_version, action });
	};
	MeridianProjects.prototype._quickStatus = function (scope, id, nextStatus, selectEl) {
		const existing = id && getRelations(this.dom)?.records(scope).find((r) => String(r.id) === String(id));
		if (!existing || nextStatus === existing.status) return;
		if (this._saving[scope]) { selectEl.value = existing.status; return; }
		this._saving[scope] = { mode: 'status', selectEl, prevStatus: existing.status };
		dispatch(this.dom.querySelector('#' + scope), 'ashlar-data-coordinator:request-update', { id, data: { status: nextStatus } });
	};
	MeridianProjects.prototype._onCommitted = function (scope, isCreate) {
		const save = this._saving[scope]; if (!save) return; this._saving[scope] = null;
		const cfg = BY_SCOPE[scope];
		if (save.mode === 'status') return this._toast(cfg.prefix, 'status-updated', 'success');
		closeCommittedModal(this.dom, cfg.modalId, cfg.formId);
		this._toast(cfg.prefix, isCreate ? 'created' : 'updated', 'success');
	};
	MeridianProjects.prototype._scopeQuery = function (e) {
		const id = window.Ashlar.router.current()?.params?.id || '', rel = e.target.getAttribute('data-meridian-project-related');
		if (e.target.id === 'project-detail') e.detail.filters = { id: [id] };
		else if (rel === 'project_id') { e.detail.filters = { ...(e.detail.filters || {}), project_id: [id] }; e.detail.sort ??= { field: 'due_date', direction: 'asc' }; }
		else if (rel === 'entity_url') { e.detail.filters = { entity_url: ['/projects/' + id] }; e.detail.sort = { field: 'created_at', direction: 'desc' }; }
		else if (e.target.id === 'project-team') this._serveProjectTeam(e.target, e.detail?.queryGen);
	};
	MeridianProjects.prototype._serveProjectTeam = async function (tableEl, queryGen) {
		await awaitDataReady(this.dom);
		if (!tableEl?.isConnected) return;
		const rel = getRelations(this.dom), prj = rel?.records('projects').find((p) => p.id === (window.Ashlar.router.current()?.params?.id || ''));
		const data = prj ? buildProjectTeamRoster(prj, rel.records('employees'), rel.records('tasks')) : [];
		dispatch(tableEl, 'ashlar-table:set-data', { data, total: data.length, filtered: data.length, ...(queryGen != null ? { queryGen } : {}) });
	};
	MeridianProjects.prototype._refreshProjectTeam = function () { const el = this.dom.querySelector('#project-team'); if (el) this._serveProjectTeam(el); };
	MeridianProjects.prototype._populateModal = async function (modal) {
		const cfg = MODALS[modal.id], form = cfg && modal.querySelector('#' + cfg.formId); if (!form) return;
		const id = hashGet(modal.id) || ''; modal.setAttribute('data-ashlar-modal-mode', id ? 'edit' : 'new');
		if (!id) {
			if (form.elements.id.value) { clearSelects(form); ashlarFill(form, null); }
			const today = todayIso();
			if (!form.elements.start_date.value) form.elements.start_date.value = today;
			if (!form.elements.due_date.value) form.elements.due_date.value = today;
			if (cfg.scope === 'projects' && form.elements.budget.value === '') form.elements.budget.value = '0';
			const prjId = cfg.scope === 'tasks' && this.dom.ownerDocument.defaultView.location.pathname.startsWith('/projects/') ? (window.Ashlar.router.current()?.params?.id || '') : '';
			if (prjId && !form.elements.project_id.value && !form.elements.project_id.getAttribute('data-ashlar-value')) { setSelectValue(form.elements.project_id, prjId); form.elements.project_id.value = prjId; }
			return;
		}
		const ver = (this._modalVer[modal.id] = (this._modalVer[modal.id] || 0) + 1);
		try {
			const record = await (await getStore(this.dom, cfg.store))?.getById(id);
			if (ver !== this._modalVer[modal.id] || !modal.isConnected || !modal.open || hashGet(modal.id) !== id) return;
			if (!record) { this._toast(cfg.prefix, 'missing', 'error'); return dispatch(modal, 'ashlar-modal:request-close', {}); }
			clearSelects(form); ashlarFill(form, { ...record, description: record.description || '', ...(cfg.scope === 'tasks' ? { assignee_id: record.assignee_id || '' } : {}) });
		} catch (_) { if (modal.isConnected && modal.open) { this._toast(cfg.prefix, 'error', 'error'); dispatch(modal, 'ashlar-modal:request-close', {}); } }
	};
	MeridianProjects.prototype._validate = function (form) {
		const rel = getRelations(this.dom), formId = form.getAttribute('id'); if (!rel || !CUSTOM_ERRORS[formId]) return;
		for (const k of ['name', 'title', 'description']) if (form.elements[k]) form.elements[k].value = form.elements[k].value.trim();
		for (const [f, err] of CUSTOM_ERRORS[formId]) if (form.elements[f]) dispatch(form.elements[f], 'ashlar-validate:clear-custom', { error: err });
		this._toastKind = null;
		const draft = serializeForm(form), isPrj = formId === 'project-form';
		const check = isPrj ? validateProjectDraft(draft, rel.records('customers'), rel.records('employees')) : validateTaskDraft(draft, rel.records('projects'), rel.records('employees'));
		if (!check.ok && form.elements[check.field]) { dispatch(form.elements[check.field], 'ashlar-validate:set-custom', { error: check.error }); this._toastKind = TOAST_MAP[(isPrj ? 'project:' : 'task:') + check.error] || null; }
	};
	MeridianProjects.prototype._refreshFilter = async function (kind) {
		const cfg = FILTERS[kind]; if (!this.dom.querySelector(cfg.sel)) return;
		const ver = ++this._filterVer[kind]; await awaitDataReady(this.dom);
		if (ver !== this._filterVer[kind]) return;
		const items = (getRelations(this.dom)?.records(cfg.entity) || []).slice().sort((a, b) => String(a[cfg.labelKey] || '').localeCompare(String(b[cfg.labelKey] || '')));
		reconcileHashedFilter(this.dom, cfg, items, bootFilters[kind]);
	};
	MeridianProjects.prototype.destroy = function () { this._filterVer.customers++; this._filterVer.assignees++; for (const id of Object.keys(MODALS)) this._modalVer[id] = (this._modalVer[id] || 0) + 1; this._ac.abort(); delete this.dom.meridianProjects; };

	registerComponent('data-meridian-projects', 'meridianProjects', MeridianProjects, 'meridian-projects', { attributes: MAIN_ATTRS });
	registerFilterSeed('data-meridian-projects-directory', 'meridianProjectsDirectory', FILTERS.customers, 'meridian-projects:directory-ready');
	registerFilterSeed('data-meridian-project-tasks-panel', 'meridianProjectTasksPanel', FILTERS.assignees, 'meridian-projects:tasks-panel-ready');
})();
