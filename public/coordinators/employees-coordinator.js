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

(function () {
	'use strict';
	if (typeof window === 'undefined' || !window.Ashlar) return;

	const { registerComponent, defineAttrs, attrSpec, dispatch, fill, ashlarFill, renderList, serializeForm, hashGet, hashSet, hashFilterDecode, hashFilterEncode } = window.Ashlar;
	const ATTRIBUTES = { 'data-meridian-employees': { type: 'marker', description: 'Coordinates Employees routes, modal fill, hierarchy checks and toasts' } };
	const DIR_ATTRIBUTES = { 'data-meridian-employees-directory': { type: 'marker', description: 'Pre-seeds hashed department filter checkboxes before filter boots' } };
	const TOAST_KIND = { manager_self: 'self', manager_cycle: 'cycle', manager_missing: 'manager-missing' };
	const AUTOSAVE_EXCLUDE = '[data-ashlar-autosave-exclude], input[type="password"]';
	const MGR_ERRORS = ['manager_self', 'manager_cycle', 'manager_missing'];
	const clearSelects = form => form.querySelectorAll('select[data-ashlar-value]').forEach(s => s.removeAttribute('data-ashlar-value'));
	const clearMgrErrs = el => el && MGR_ERRORS.forEach(error => dispatch(el, 'ashlar-validate:clear-custom', { error }));
	const removeDraft = form => { try { localStorage.removeItem(form?.ashlarAutosave?.key); } catch (_) {} };
	const isRelStore = s => s === 'meridian_tasks' || s === 'meridian_projects';
	let bootDeptValues = window.location.pathname === '/employees' ? (hashFilterDecode(hashGet('employees-department'))?.values || null) : null;

	function syncDepartments(root, filter, departments, selected) {
		const tpl = root.querySelector('template[data-ashlar-template="employee-department-option"]');
		if (!tpl || !filter) return;
		const existing = new Map(Array.from(filter.querySelectorAll('[data-ashlar-filter-value]'), el => [el.value, el]));
		for (const [dept, el] of existing) if (!departments.includes(dept)) el.closest('li')?.remove();
		for (const department of departments) {
			if (existing.has(department)) { existing.get(department).checked = selected.includes(department); continue; }
			const node = tpl.content.cloneNode(true); fill(node, { department });
			const input = node.querySelector('input'); if (input) input.checked = selected.includes(department);
			filter.append(node);
		}
	}

	function MeridianEmployees(dom) {
		this.dom = dom; defineAttrs(this, dom, attrSpec(ATTRIBUTES));
		this._deptsVer = this._modalVer = 0; this._resetSave(); this._toastKind = '';
		this._pendingDeletes = new Set(); this._navigateAfterDelete = false; this._ac = new AbortController();
		const { signal } = this._ac, on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });
		const isForm = el => Boolean(el?.matches?.('#employee-form'));
		const requestDelete = (id, nav) => {
			if (!id || this._pendingDeletes.has(id)) return;
			this._pendingDeletes.add(id); if (nav) this._navigateAfterDelete = true;
			dispatch(dom.querySelector('#employees'), 'ashlar-data-coordinator:request-delete', { id });
		};

		for (const ev of ['ashlar-list:request-data', 'ashlar-table:request-data']) on(ev, e => this._scopeQuery(e), true);
		on('ashlar-table:rows-rendered', e => {
			if (e.target.id !== 'employees-table' && e.target.id !== 'employee-tasks') return;
			for (const tr of e.target.querySelectorAll('tbody > tr')) if (tr._ashlarRecord) fill(tr, tr._ashlarRecord);
			if (e.target.id === 'employees-table') this._contacts(e.target);
		});
		on('ashlar-list:rendered', e => { if (e.target.id === 'employee-detail') this._contacts(e.target); });
		on('ashlar-modal:open', e => { if (e.target.id === 'employee-modal') this._populateModal(e.target); });
		dom.ownerDocument.defaultView.addEventListener('hashchange', () => {
			const modal = dom.querySelector('#employee-modal'), id = modal?.open ? hashGet(modal.id) : undefined;
			if (id === null) dispatch(modal, 'ashlar-modal:request-close', {});
			else if (id !== undefined && id !== (modal.querySelector('#employee-form')?.elements.id.value || '')) this._populateModal(modal);
		}, { signal });
		on('ashlar-autosave:before-restore', e => {
			if (!isForm(e.target)) return;
			if (hashGet('employee-modal') || !e.detail?.data || typeof e.detail.data !== 'object' || Array.isArray(e.detail.data)) return e.preventDefault();
			delete e.detail.data.id; delete e.detail.data._method;
		});
		on('ashlar-autosave:saved', e => { if (isForm(e.target) && (!dom.querySelector('#employee-modal')?.open || hashGet('employee-modal') || e.target.elements.id.value)) removeDraft(e.target); });
		on('reset', e => { if (isForm(e.target)) clearSelects(e.target); });
		on('change', e => {
			if (e.target?.id !== 'employee-manager-id') return;
			clearMgrErrs(e.target);
			e.target.value ? e.target.setAttribute('data-ashlar-value', e.target.value) : e.target.removeAttribute('data-ashlar-value');
		});
		on('ashlar-validate:request-validate', e => { if (isForm(e.target)) this._validate(e.target); }, true);
		on('submit', e => { if (isForm(e.target) && !this._relations()?.isLoaded('employees')) { e.preventDefault(); this._toast('error', 'error'); } }, true);
		on('submit', e => this._onSubmit(e));
		on('ashlar-table:row-action', e => { if (e.target.id === 'employees-table' && e.detail?.action === 'delete') requestDelete(e.detail.id, false); });
		on('click', e => { const id = e.target.closest?.('[data-meridian-employee-delete]')?.getAttribute('data-meridian-employee-delete'); if (id) requestDelete(id, true); });
		on('ashlar-data-store:created', ({ detail: d }) => {
			if (d?.store === 'meridian_employees' && this._savingMode === 'create' && d.record?.id?.startsWith('_temp_')) this._savingTempId = d.tempId || d.record.id;
			if (isRelStore(d?.store) && !d.record?.id?.startsWith('_temp_')) this._refreshRelatedProjects();
		});
		on('ashlar-data-store:updated', ({ detail: d }) => this._onUpdated(d));
		on('ashlar-data-store:deleted', ({ detail: d }) => this._onDeleted(d));
		on('meridian-employees:delete-rejected', ({ detail }) => {
			if (!detail?.ids?.some(id => this._pendingDeletes.delete(id))) return;
			this._navigateAfterDelete = false;
			this._toast(detail.reason === 'linked' ? 'blocked' : 'error', detail.reason === 'linked' ? 'warn' : 'error');
		});
		on('meridian-employees:hierarchy-rejected', ({ detail }) => {
			if (!this._savingMode) return;
			this._resetSave();
			const kind = TOAST_KIND[detail?.reason];
			this._toast(kind || 'error', kind ? 'warn' : 'error');
		});
		on('ashlar-data-store:mutation-error', ({ detail: d }) => {
			if (d?.store !== 'meridian_employees' || (!this._savingMode && !this._pendingDeletes.size)) return;
			this._resetSave(); this._pendingDeletes.clear(); this._navigateAfterDelete = false; this._toast('error', 'error');
		});
		on('meridian-data:ready', () => this._refreshRelatedProjects());
		on('meridian-employees:directory-ready', () => this._refreshDepartments());
		on('meridian-demo-reset:completed', () => { this._refreshDepartments(); this._refreshRelatedProjects(); });
		on('ashlar-router:before-navigate', e => {
			const source = dom.querySelector('#employees-directory') && e.detail?.to !== '/employees' && dom.querySelector('#employees');
			if (!source) return;
			source.setAttribute('data-ashlar-search', '');
			for (const k of ['filters', 'sort-field', 'sort-direction']) source.removeAttribute('data-ashlar-data-coordinator-' + k);
		});
		for (const modal of dom.querySelectorAll('#employee-modal[open]')) this._populateModal(modal);
		for (const el of dom.querySelectorAll('#employee-detail, [data-meridian-employee-related]')) {
			const kind = el.hasAttribute('data-ashlar-list') ? 'list' : 'table';
			dispatch(el, 'ashlar-' + kind + ':request-data', { [kind]: el.getAttribute('data-ashlar-' + kind), filters: {}, sort: null, search: '' });
		}
		if (dom.querySelector('#employee-department-filter')) this._refreshDepartments();
	}

	MeridianEmployees.prototype._resetSave = function () { this._savingMode = this._savingId = this._savingTempId = ''; };
	MeridianEmployees.prototype._relations = function () { return this.dom.querySelector('#meridian-data-layer')?.meridianRelations || null; };
	MeridianEmployees.prototype._store = async function () { await this.dom.querySelector('#meridian-data-layer')?.meridianLocalPersistence?.ready; return this.dom.querySelector('#meridian_employees')?.ashlarDataStore || null; };
	MeridianEmployees.prototype._toast = function (kind, type) {
		const root = this.dom.querySelector('#employee-dict');
		if (root) dispatch(this.dom.ownerDocument.defaultView, 'ashlar-toast:enqueue', { type, title: message(root, 'employee-' + kind + '-title'), message: message(root, 'employee-' + kind + '-message') });
	};
	MeridianEmployees.prototype._onSubmit = function (e) {
		if (!e.target?.matches?.('#employee-form')) return;
		const form = e.target;
		if (e.defaultPrevented) {
			if (this._toastKind) { this._toast(this._toastKind, 'warn'); this._toastKind = ''; }
			if (!hashGet('employee-modal') && !form.elements.id.value && form.ashlarAutosave?.key) try { localStorage.setItem(form.ashlarAutosave.key, JSON.stringify(serializeForm(form, { exclude: AUTOSAVE_EXCLUDE }))); } catch (_) {}
			return;
		}
		if (this._savingMode) return e.preventDefault();
		this._savingMode = form.elements.id.value ? 'edit' : 'create'; this._savingId = form.elements.id.value || ''; this._savingTempId = '';
	};
	MeridianEmployees.prototype._onUpdated = function (d) {
		if (isRelStore(d?.store) && !d.record?.id?.startsWith('_temp_')) this._refreshRelatedProjects();
		if (d?.store !== 'meridian_employees' || d.record?.id?.startsWith('_temp_')) return;
		const isCreate = this._savingMode === 'create' && String(d.previous?.id || '').startsWith('_temp_') && (!this._savingTempId || d.previous.id === this._savingTempId);
		if (isCreate || (this._savingMode === 'edit' && d.record.id === this._savingId)) {
			this._resetSave();
			const modal = this.dom.querySelector('#employee-modal'), form = modal?.querySelector('#employee-form');
			if (form) { removeDraft(form); clearSelects(form); ashlarFill(form, null); }
			if (modal?.open) dispatch(modal, 'ashlar-modal:request-close', {});
			this._toast(isCreate ? 'created' : 'updated', 'success');
		}
		if (!d.previous || d.record.department !== d.previous.department || d.previous.id !== d.record.id) this._refreshDepartments();
	};
	MeridianEmployees.prototype._onDeleted = function (d) {
		if (isRelStore(d?.store)) return this._refreshRelatedProjects();
		if (d?.store !== 'meridian_employees' || !this._pendingDeletes.delete(d.id)) return;
		this._toast('deleted', 'success'); this._refreshDepartments();
		if (this._navigateAfterDelete) { this._navigateAfterDelete = false; window.Ashlar.router?.navigate?.('/employees'); }
	};
	MeridianEmployees.prototype._scopeQuery = function (e) {
		const id = window.Ashlar.router.current()?.params?.id || '', field = e.target.getAttribute('data-meridian-employee-related');
		if (e.target.id === 'employee-detail') { e.detail.filters = { id: [id] }; return; }
		if (field === 'assignee_id') { e.detail.filters = { assignee_id: [id] }; e.detail.sort ??= { field: 'due_date', direction: 'asc' }; }
		else if (field === 'projects') { const rel = this._relations(), ids = (rel?.isLoaded('projects') && rel.isLoaded('tasks')) ? findEmployeeProjectIds(id, rel.records('projects'), rel.records('tasks')) : []; e.detail.filters = { id: ids.length ? ids : ['__none__'] }; }
		else if (field === 'manager_id') { e.detail.filters = { manager_id: [id] }; e.detail.sort ??= { field: 'full_name', direction: 'asc' }; }
		else if (field === 'entity_id') { e.detail.filters = { entity_id: [id], entity_type: ['employees'] }; e.detail.sort = { field: 'created_at', direction: 'desc' }; }
	};
	MeridianEmployees.prototype._refreshRelatedProjects = async function () {
		const el = this.dom.querySelector('#employee-projects'); if (!el) return;
		await this.dom.querySelector('#meridian-data-layer')?.meridianRelations?.settled;
		if (el.isConnected) dispatch(el, 'ashlar-table:request-data', { table: 'employee-projects', filters: {}, sort: null, search: '' });
	};
	MeridianEmployees.prototype._contacts = function (root) {
		for (const host of root.querySelectorAll('[data-meridian-contact]')) { const { contactText: text, contactHref: href } = host.dataset; renderList(host, text && href ? [{ href, text }] : [], 'employee-contact', item => item.href, fill); }
	};
	MeridianEmployees.prototype._populateModal = async function (modal) {
		const form = modal.querySelector('#employee-form'); if (!form) return;
		const id = hashGet(modal.id) || ''; clearSelects(form); modal.setAttribute('data-ashlar-modal-mode', id ? 'edit' : 'new'); this._refreshDepartments();
		if (!id) { if (form.elements.id.value) ashlarFill(form, null); if (!form.elements.hire_date.value) form.elements.hire_date.value = new Date().toISOString().slice(0, 10); return; }
		const ver = ++this._modalVer;
		try {
			const record = await (await this._store())?.getById(id);
			if (ver !== this._modalVer || !modal.isConnected || !modal.open || hashGet(modal.id) !== id) return;
			if (!record) { this._toast('missing', 'error'); return dispatch(modal, 'ashlar-modal:request-close', {}); }
			clearSelects(form); ashlarFill(form, { ...record, manager_id: record.manager_id || '', phone: record.phone || '' });
		} catch (_) { if (modal.isConnected && modal.open) { this._toast('error', 'error'); dispatch(modal, 'ashlar-modal:request-close', {}); } }
	};
	MeridianEmployees.prototype._validate = function (form) {
		const rel = this._relations(), mgrEl = form.elements.manager_id; if (!rel) return;
		for (const k of ['full_name', 'position', 'department', 'email', 'phone']) if (form.elements[k]) form.elements[k].value = form.elements[k].value.trim();
		clearMgrErrs(mgrEl); this._toastKind = '';
		const check = validateEmployeeHierarchy(rel.records('employees'), form.elements.id.value, mgrEl.value);
		if (!check.ok) { dispatch(mgrEl, 'ashlar-validate:set-custom', { error: check.error }); this._toastKind = TOAST_KIND[check.error] || 'error'; }
	};
	MeridianEmployees.prototype._refreshDepartments = async function () {
		const filter = this.dom.querySelector('#employee-department-filter'), suggestions = this.dom.querySelector('#employee-department-options');
		if (!filter && !suggestions) return;
		const ver = ++this._deptsVer, layer = this.dom.querySelector('#meridian-data-layer');
		await layer?.meridianLocalPersistence?.ready; await layer?.meridianRelations?.settled;
		if (ver !== this._deptsVer) return;
		const departments = [...new Set((this._relations()?.records('employees') || []).map(r => r.department).filter(Boolean))].sort();
		if (filter?.isConnected) {
			let selected = hashFilterDecode(hashGet('employees-department'))?.values || [];
			if (!selected.length && bootDeptValues?.length) selected = bootDeptValues;
			bootDeptValues = null; syncDepartments(this.dom, filter, departments, selected);
			const valid = selected.filter(d => departments.includes(d));
			if (valid.length) { filter.setAttribute('data-ashlar-filter-values', valid.map(encodeURIComponent).join(',')); if (!hashGet('employees-department')) hashSet('employees-department', hashFilterEncode('department', valid)); }
			else if (selected.length) { filter.removeAttribute('data-ashlar-filter-values'); hashSet('employees-department', null); }
		}
		if (suggestions?.isConnected) renderList(suggestions, departments.map(department => ({ department })), 'employee-department-suggestion', i => i.department, fill);
	};
	MeridianEmployees.prototype.destroy = function () { this._deptsVer++; this._modalVer++; this._ac.abort(); delete this.dom.meridianEmployees; };

	function MeridianEmployeesDirectory(dom) {
		this.dom = dom; defineAttrs(this, dom, attrSpec(DIR_ATTRIBUTES));
		const values = hashFilterDecode(hashGet('employees-department'))?.values || [];
		if (values.length) syncDepartments(dom, dom.querySelector('#employee-department-filter'), values, values);
		dispatch(dom, 'meridian-employees:directory-ready', {});
	}
	MeridianEmployeesDirectory.prototype.destroy = function () { delete this.dom.meridianEmployeesDirectory; };

	registerComponent('data-meridian-employees', 'meridianEmployees', MeridianEmployees, 'meridian-employees', { attributes: ATTRIBUTES });
	registerComponent('data-meridian-employees-directory', 'meridianEmployeesDirectory', MeridianEmployeesDirectory, 'meridian-employees-directory', { attributes: DIR_ATTRIBUTES });
})();
