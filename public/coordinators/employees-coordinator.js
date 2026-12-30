/**
 * Meridian Operations — Employees UI Coordinator (`data-meridian-employees`)
 * §9.5: 1) Route scoping, modal fill, hierarchy checks, department filter sync, contacts,
 * row visibility bindings, delete navigation & toasts for `/employees` and `/employees/:id`.
 * 2) Native Ashlar owns table, list, search, filter, sort, tabs, options, modal, form, validate,
 * autosave, confirm, progress & store writes. 3) Listens on `this.dom` (+ `hashchange`).
 * 4) Dispatches CQS requests/errors/toasts & calls `ashlarFill`/`fill`/`renderList`.
 * 5) Zero `document.*`, `createElement`/`innerHTML`, JS UI text, or direct store writes.
 */
import { message } from '../models/messages.js';
import { findEmployeeProjectIds, validateEmployeeHierarchy } from '../models/delivery-model.js';
import {
	isTempId, todayIso, getLayer, getRelations, getStore, awaitDataReady,
	clearSelects, preserveNewDraft, fillTableRows, renderContacts,
	captureBootFilter, reconcileHashedFilter, registerFilterSeed,
	bindModalLifecycle, closeCommittedModal, resetCoordinatorQuery, reissueScopedRequests
} from './_ui-helpers.js';

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, dispatch, fill, ashlarFill, renderList, hashGet } = window.Ashlar;
	const ATTRIBUTES = { 'data-meridian-employees': { type: 'marker', description: 'Coordinates Employees routes, modal fill, hierarchy checks and toasts' } };
	const MODALS = { 'employee-modal': { formId: 'employee-form' } };
	const DEPT_FILTER = { sel: '#employee-department-filter', hashKey: 'employees-department', fk: 'department', valKey: 'department', labelKey: 'department', tpl: 'employee-department-option' };
	const TOAST_KIND = { manager_self: 'self', manager_cycle: 'cycle', manager_missing: 'manager-missing' };
	const MGR_ERRORS = ['manager_self', 'manager_cycle', 'manager_missing'];
	const clearMgrErrs = (el) => el && MGR_ERRORS.forEach((error) => dispatch(el, 'ashlar-validate:clear-custom', { error }));
	const isRelStore = (s) => s === 'meridian_tasks' || s === 'meridian_projects';
	const bootDepts = captureBootFilter((p) => p === '/employees', DEPT_FILTER.hashKey);

	function MeridianEmployees(dom) {
		this.dom = dom; defineAttrs(this, dom, attrSpec(ATTRIBUTES));
		this._deptsVer = this._modalVer = 0; this._saving = false; this._toastKind = '';
		this._pendingDeletes = new Set(); this._navigateAfterDelete = false; this._ac = new AbortController();
		const { signal } = this._ac, on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });
		const requestDelete = (id, nav) => {
			if (!id || this._pendingDeletes.has(id)) return;
			this._pendingDeletes.add(id); if (nav) this._navigateAfterDelete = true;
			dispatch(dom.querySelector('#employees'), 'ashlar-data-coordinator:request-delete', { id });
		};
		const modalFor = bindModalLifecycle(dom, signal, MODALS, (modal) => this._populateModal(modal));

		for (const ev of ['ashlar-list:request-data', 'ashlar-table:request-data']) on(ev, (e) => this._scopeQuery(e), true);
		on('ashlar-table:rows-rendered', (e) => {
			if (e.target.id !== 'employees-table' && e.target.id !== 'employee-tasks') return;
			fillTableRows(e.target);
			if (e.target.id === 'employees-table') renderContacts(e.target, 'employee-contact');
		});
		on('ashlar-list:rendered', (e) => { if (e.target.id === 'employee-detail') renderContacts(e.target, 'employee-contact'); });
		on('change', (e) => { if (e.target?.id === 'employee-manager-id') clearMgrErrs(e.target); });
		on('ashlar-validate:request-validate', (e) => { if (modalFor(e.target)) this._validate(e.target); }, true);
		on('submit', (e) => { if (modalFor(e.target) && !getRelations(dom)?.isLoaded('employees')) { e.preventDefault(); this._toast('error', 'error'); } }, true);
		on('submit', (e) => {
			if (!modalFor(e.target)) return;
			if (e.defaultPrevented) {
				if (this._toastKind) { this._toast(this._toastKind, 'warn'); this._toastKind = ''; }
				return preserveNewDraft(e.target, Boolean(hashGet('employee-modal') || e.target.elements.id.value));
			}
			if (this._saving) return e.preventDefault();
			this._saving = true;
		});
		on('ashlar-table:row-action', (e) => { if (e.target.id === 'employees-table' && e.detail?.action === 'delete') requestDelete(e.detail.id, false); });
		on('click', (e) => { const id = e.target.closest?.('[data-meridian-employee-delete]')?.getAttribute('data-meridian-employee-delete'); if (id) requestDelete(id, true); });
		on('ashlar-data-store:created', ({ detail: d }) => { if (isRelStore(d?.store) && !isTempId(d.record?.id)) this._refreshRelatedProjects(); });
		on('ashlar-data-store:updated', ({ detail: d }) => {
			if (isRelStore(d?.store) && !isTempId(d.record?.id)) this._refreshRelatedProjects();
			if (d?.store !== 'meridian_employees' || isTempId(d.record?.id)) return;
			if (this._saving) {
				this._saving = false;
				closeCommittedModal(dom, 'employee-modal', 'employee-form');
				this._toast(isTempId(d.previous?.id) ? 'created' : 'updated', 'success');
			}
			if (!d.previous || d.record.department !== d.previous.department || d.previous.id !== d.record.id) this._refreshDepartments();
		});
		on('ashlar-data-store:deleted', ({ detail: d }) => {
			if (isRelStore(d?.store)) return this._refreshRelatedProjects();
			if (d?.store !== 'meridian_employees' || !this._pendingDeletes.delete(d.id)) return;
			this._toast('deleted', 'success'); this._refreshDepartments();
			if (this._navigateAfterDelete) { this._navigateAfterDelete = false; window.Ashlar.router?.navigate?.('/employees'); }
		});
		on('meridian-employees:delete-rejected', ({ detail }) => {
			if (!detail?.ids?.some((id) => this._pendingDeletes.delete(id))) return;
			this._navigateAfterDelete = false; this._toast(detail.reason === 'linked' ? 'blocked' : 'error', detail.reason === 'linked' ? 'warn' : 'error');
		});
		on('meridian-employees:hierarchy-rejected', ({ detail }) => {
			if (!this._saving) return;
			this._saving = false; const kind = TOAST_KIND[detail?.reason];
			this._toast(kind || 'error', kind ? 'warn' : 'error');
		});
		on('ashlar-data-store:mutation-error', ({ detail: d }) => {
			if (d?.store !== 'meridian_employees' || (!this._saving && !this._pendingDeletes.size)) return;
			this._saving = false; this._pendingDeletes.clear(); this._navigateAfterDelete = false; this._toast('error', 'error');
		});
		on('meridian-data:ready', () => this._refreshRelatedProjects());
		on('meridian-employees:directory-ready', () => this._refreshDepartments());
		on('meridian-demo-reset:completed', () => { this._refreshDepartments(); this._refreshRelatedProjects(); });
		on('ashlar-router:before-navigate', (e) => { if (dom.querySelector('#employees-directory') && e.detail?.to !== '/employees') resetCoordinatorQuery(dom, 'employees'); });

		for (const modal of dom.querySelectorAll('#employee-modal[open]')) this._populateModal(modal);
		reissueScopedRequests(dom, '#employee-detail, [data-meridian-employee-related]');
		if (dom.querySelector(DEPT_FILTER.sel)) this._refreshDepartments();
	}

	MeridianEmployees.prototype._toast = function (kind, type) {
		const root = this.dom.querySelector('#employee-dict');
		if (root) dispatch(this.dom.ownerDocument.defaultView, 'ashlar-toast:enqueue', { type, title: message(root, 'employee-' + kind + '-title'), message: message(root, 'employee-' + kind + '-message') });
	};
	MeridianEmployees.prototype._scopeQuery = function (e) {
		const id = window.Ashlar.router.current()?.params?.id || '', field = e.target.getAttribute('data-meridian-employee-related');
		if (e.target.id === 'employee-detail') { e.detail.filters = { id: [id] }; return; }
		if (field === 'assignee_id') { e.detail.filters = { assignee_id: [id] }; e.detail.sort ??= { field: 'due_date', direction: 'asc' }; }
		else if (field === 'projects') {
			const rel = getRelations(this.dom), ids = (rel?.isLoaded('projects') && rel.isLoaded('tasks')) ? findEmployeeProjectIds(id, rel.records('projects'), rel.records('tasks')) : [];
			e.detail.filters = { id: ids.length ? ids : ['__none__'] };
		} else if (field === 'manager_id') { e.detail.filters = { manager_id: [id] }; e.detail.sort ??= { field: 'full_name', direction: 'asc' }; }
		else if (field === 'entity_id') { e.detail.filters = { entity_id: [id], entity_type: ['employees'] }; e.detail.sort = { field: 'created_at', direction: 'desc' }; }
	};
	MeridianEmployees.prototype._refreshRelatedProjects = async function () {
		const el = this.dom.querySelector('#employee-projects'); if (!el) return;
		await getLayer(this.dom)?.meridianRelations?.settled;
		if (el.isConnected) dispatch(el, 'ashlar-table:request-data', { table: 'employee-projects', filters: {}, sort: null, search: '' });
	};
	MeridianEmployees.prototype._populateModal = async function (modal) {
		const form = modal.querySelector('#employee-form'); if (!form) return;
		const id = hashGet(modal.id) || ''; modal.setAttribute('data-ashlar-modal-mode', id ? 'edit' : 'new'); this._refreshDepartments();
		if (!id) {
			if (form.elements.id.value) { clearSelects(form); ashlarFill(form, null); }
			if (!form.elements.hire_date.value) form.elements.hire_date.value = todayIso();
			return;
		}
		const ver = ++this._modalVer;
		try {
			const record = await (await getStore(this.dom, 'meridian_employees'))?.getById(id);
			if (ver !== this._modalVer || !modal.isConnected || !modal.open || hashGet(modal.id) !== id) return;
			if (!record) { this._toast('missing', 'error'); return dispatch(modal, 'ashlar-modal:request-close', {}); }
			clearSelects(form); ashlarFill(form, { ...record, manager_id: record.manager_id || '', phone: record.phone || '' });
		} catch (_) { if (modal.isConnected && modal.open) { this._toast('error', 'error'); dispatch(modal, 'ashlar-modal:request-close', {}); } }
	};
	MeridianEmployees.prototype._validate = function (form) {
		const rel = getRelations(this.dom), mgrEl = form.elements.manager_id; if (!rel) return;
		for (const k of ['full_name', 'position', 'department', 'email', 'phone']) if (form.elements[k]) form.elements[k].value = form.elements[k].value.trim();
		clearMgrErrs(mgrEl); this._toastKind = '';
		const check = validateEmployeeHierarchy(rel.records('employees'), form.elements.id.value, mgrEl.value);
		if (!check.ok) { dispatch(mgrEl, 'ashlar-validate:set-custom', { error: check.error }); this._toastKind = TOAST_KIND[check.error] || 'error'; }
	};
	MeridianEmployees.prototype._refreshDepartments = async function () {
		const filter = this.dom.querySelector(DEPT_FILTER.sel), suggestions = this.dom.querySelector('#employee-department-options');
		if (!filter && !suggestions) return;
		const ver = ++this._deptsVer; await awaitDataReady(this.dom);
		if (ver !== this._deptsVer) return;
		const items = [...new Set((getRelations(this.dom)?.records('employees') || []).map((r) => r.department).filter(Boolean))].sort().map((department) => ({ department }));
		if (filter?.isConnected) reconcileHashedFilter(this.dom, DEPT_FILTER, items, bootDepts);
		if (suggestions?.isConnected) renderList(suggestions, items, 'employee-department-suggestion', (i) => i.department, fill);
	};
	MeridianEmployees.prototype.destroy = function () { this._deptsVer++; this._modalVer++; this._ac.abort(); delete this.dom.meridianEmployees; };

	registerComponent('data-meridian-employees', 'meridianEmployees', MeridianEmployees, 'meridian-employees', { attributes: ATTRIBUTES });
	registerFilterSeed('data-meridian-employees-directory', 'meridianEmployeesDirectory', DEPT_FILTER, 'meridian-employees:directory-ready');
})();
