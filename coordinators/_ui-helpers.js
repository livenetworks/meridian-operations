/**
 * Shared UI coordinator helpers for Meridian Operations modules.
 * Parallel to `_rollup-runner.js`: keeps modal/hash/autosave lifecycle, hashed filter
 * seeding/reconciliation, contact rendering, and store/relations access in one place.
 */
import { isTempId, todayIso } from '../models/_shared.js';

export { isTempId, todayIso };
export const AUTOSAVE_EXCLUDE = '[data-ashlar-autosave-exclude], input[type="password"]';
export const getLayer = (dom) => dom.querySelector('#meridian-data-layer');
export const getRelations = (dom) => getLayer(dom)?.meridianRelations || null;
export const awaitDataReady = async (dom) => { const layer = getLayer(dom); await layer?.meridianLocalPersistence?.ready; await layer?.meridianRelations?.settled; };
export const getStore = async (dom, storeId) => { await getLayer(dom)?.meridianLocalPersistence?.ready; return dom.querySelector('#' + storeId)?.ashlarDataStore || null; };
export const clearSelects = (root) => root.querySelectorAll('select[data-ashlar-value]').forEach((s) => s.removeAttribute('data-ashlar-value'));
export const setSelectValue = (sel, val) => (val ? sel.setAttribute('data-ashlar-value', val) : sel.removeAttribute('data-ashlar-value'));
export const writeDraft = (form, raw) => { if (form?.ashlarAutosave?.key && raw != null) try { localStorage.setItem(form.ashlarAutosave.key, raw); } catch (_) {} };
export const removeDraft = (form) => { try { localStorage.removeItem(form?.ashlarAutosave?.key); } catch (_) {} };
export const preserveNewDraft = (form, isEdit = false) => {
	if (!isEdit && form?.ashlarAutosave?.key) try { writeDraft(form, JSON.stringify(window.Ashlar.serializeForm(form, { exclude: AUTOSAVE_EXCLUDE }))); } catch (_) {}
};

export function resetCoordinatorQuery(dom, ...ids) {
	for (const id of ids) {
		const el = dom.querySelector('#' + id);
		if (!el) continue;
		el.setAttribute('data-ashlar-search', '');
		for (const k of ['filters', 'sort-field', 'sort-direction']) el.removeAttribute('data-ashlar-data-coordinator-' + k);
	}
}

export function reissueScopedRequests(dom, selector) {
	for (const el of dom.querySelectorAll(selector)) {
		const kind = el.hasAttribute('data-ashlar-list') ? 'list' : 'table';
		window.Ashlar.dispatch(el, 'ashlar-' + kind + ':request-data', { [kind]: el.getAttribute('data-ashlar-' + kind), filters: {}, sort: null, search: '' });
	}
}

export function fillTableRows(tableEl, afterRow) {
	for (const tr of tableEl.querySelectorAll('tbody > tr')) {
		if (!tr._ashlarRecord) continue;
		window.Ashlar.fill(tr, tr._ashlarRecord);
		afterRow?.(tr, tr._ashlarRecord);
	}
}

export function renderContacts(root, tplName) {
	const { renderList, fill } = window.Ashlar;
	for (const host of root.querySelectorAll('[data-meridian-contact]')) {
		const { contactText: text, contactHref: href } = host.dataset;
		renderList(host, text && href ? [{ href, text }] : [], tplName, (i) => i.href, fill);
	}
}

export const captureBootFilter = (matchPath, hashKey) => (
	matchPath(window.location.pathname) ? { values: window.Ashlar.hashFilterDecode(window.Ashlar.hashGet(hashKey))?.values || null } : { values: null }
);

export function syncCheckboxFilter(root, filter, tplName, items, valKey, labelKey, selected) {
	const tpl = root.querySelector(`template[data-ashlar-template="${tplName}"]`);
	if (!tpl || !filter) return;
	const ids = new Set(items.map((r) => r[valKey]));
	const existing = new Map(Array.from(filter.querySelectorAll('[data-ashlar-filter-value]'), (el) => [el.getAttribute('data-ashlar-filter-value'), el]));
	for (const [id, el] of existing) if (!ids.has(id)) el.closest('li')?.remove();
	for (const item of items) {
		const val = item[valKey], input = existing.get(val);
		if (input) {
			const span = input.closest('li')?.querySelector(`[data-ashlar-field="${labelKey}"]`);
			if (span && span.textContent !== item[labelKey]) span.textContent = item[labelKey];
			input.checked = selected.includes(val);
			continue;
		}
		const node = tpl.content.cloneNode(true);
		window.Ashlar.fill(node, item);
		const el = node.querySelector('input');
		if (el) el.checked = selected.includes(val);
		filter.append(node);
	}
}

export function reconcileHashedFilter(root, cfg, items, boot) {
	const { hashGet, hashSet, hashFilterDecode, hashFilterEncode } = window.Ashlar;
	const filter = root.querySelector(cfg.sel);
	if (!filter?.isConnected) return;
	const ids = new Set(items.map((r) => r[cfg.valKey]));
	let selected = hashFilterDecode(hashGet(cfg.hashKey))?.values || [];
	if (!selected.length && boot?.values?.length) selected = boot.values;
	if (boot) boot.values = null;
	syncCheckboxFilter(root, filter, cfg.tpl, items, cfg.valKey, cfg.labelKey, selected);
	const valid = selected.filter((v) => ids.has(v));
	if (valid.length) {
		filter.setAttribute('data-ashlar-filter-values', valid.map(encodeURIComponent).join(','));
		if (!hashGet(cfg.hashKey) || valid.length !== selected.length) hashSet(cfg.hashKey, hashFilterEncode(cfg.fk, valid));
	} else if (selected.length) {
		filter.removeAttribute('data-ashlar-filter-values');
		hashSet(cfg.hashKey, null);
	}
}

export function registerFilterSeed(attr, prop, cfg, eventName) {
	const { registerComponent, defineAttrs, attrSpec, dispatch, hashGet, hashFilterDecode } = window.Ashlar;
	const attrs = { [attr]: { type: 'marker', description: `Pre-seeds hashed ${cfg.hashKey} filter checkboxes before filter boots` } };
	function Ctor(dom) {
		this.dom = dom; defineAttrs(this, dom, attrSpec(attrs));
		const values = hashFilterDecode(hashGet(cfg.hashKey))?.values || [];
		if (values.length) syncCheckboxFilter(dom, dom.querySelector(cfg.sel), cfg.tpl, values.map((v) => ({ [cfg.valKey]: v, [cfg.labelKey]: v })), cfg.valKey, cfg.labelKey, values);
		dispatch(dom, eventName, {});
	}
	Ctor.prototype.destroy = function () { delete this.dom[prop]; };
	registerComponent(attr, prop, Ctor, attr.slice(5), { attributes: attrs });
}

export function bindModalLifecycle(dom, signal, modals, populate, skipRestore) {
	const { dispatch, hashGet } = window.Ashlar;
	const modalIds = Object.keys(modals), hashOpened = new Set(), restoring = new Set();
	const formToModal = Object.fromEntries(modalIds.map((id) => [modals[id].formId, id]));
	const modalFor = (el) => (el?.getAttribute && formToModal[el.getAttribute('id')]) || null;
	const on = (type, fn, capture = false) => dom.addEventListener(type, fn, { signal, capture });

	on('ashlar-modal:open', (e) => {
		if (!modals[e.target.id]) return;
		hashGet(e.target.id) !== null ? hashOpened.add(e.target.id) : hashOpened.delete(e.target.id);
		populate(e.target);
	});
	on('ashlar-modal:close', (e) => { if (modals[e.target.id]) hashOpened.delete(e.target.id); });
	dom.ownerDocument.defaultView.addEventListener('hashchange', () => {
		for (const modalId of modalIds) {
			const modal = dom.querySelector('#' + modalId), id = modal?.open ? hashGet(modalId) : undefined;
			if (id === null) { if (hashOpened.has(modalId)) dispatch(modal, 'ashlar-modal:request-close', {}); }
			else if (id !== undefined && id !== (modal.querySelector('#' + modals[modalId].formId)?.elements.id.value || '')) { hashOpened.add(modalId); populate(modal); }
		}
	}, { signal });
	on('ashlar-autosave:before-restore', (e) => {
		const modalId = modalFor(e.target); if (!modalId) return;
		if (hashGet(modalId) || skipRestore?.(e, modalId) || !e.detail?.data || typeof e.detail.data !== 'object' || Array.isArray(e.detail.data)) return e.preventDefault();
		delete e.detail.data.id; delete e.detail.data._method;
		// Clear stale stamps for absent/null/empty keys; populateForm stamps present values right after (core/form.js).
		for (const s of e.target.querySelectorAll('select[data-ashlar-options]')) {
			if (!Object.hasOwn(e.detail.data, s.name) || e.detail.data[s.name] == null || e.detail.data[s.name] === '') s.removeAttribute('data-ashlar-value');
		}
		restoring.add(e.target);
	});
	on('ashlar-autosave:restored', (e) => { if (modalFor(e.target)) restoring.delete(e.target); });
	on('ashlar-options:set-data', (e) => {
		const sel = e.target, stamped = sel?.getAttribute?.('data-ashlar-value');
		if (stamped && modalFor(sel.form) && sel.value === stamped) sel.removeAttribute('data-ashlar-value');
	});
	// Ignore synthetic change events emitted by autosave._restore() or ashlarFill() before options hydrate.
	on('change', (e) => { if (e.target?.matches?.('select[data-ashlar-options]') && modalFor(e.target.form) && !restoring.has(e.target.form) && e.target.options.length > 1) e.target.removeAttribute('data-ashlar-value'); }, true);
	on('ashlar-autosave:saved', (e) => {
		const modalId = modalFor(e.target);
		if (modalId && (!dom.querySelector('#' + modalId)?.open || hashGet(modalId) || e.target.elements.id.value)) removeDraft(e.target);
	});
	on('reset', (e) => { if (modalFor(e.target)) clearSelects(e.target); });
	return modalFor;
}

export function closeCommittedModal(dom, modalId, formId) {
	const modal = dom.querySelector('#' + modalId), form = modal?.querySelector('#' + formId);
	if (form) { removeDraft(form); clearSelects(form); window.Ashlar.ashlarFill(form, null); }
	if (modal?.open) window.Ashlar.dispatch(modal, 'ashlar-modal:request-close', {});
}

export const ANALYTICS_ENTITIES = Object.freeze(['customers', 'product_categories', 'products', 'orders', 'order_items', 'payments', 'employees', 'projects', 'tasks']);
export const readAnalyticsDatasets = (rel) => Object.fromEntries(ANALYTICS_ENTITIES.map((k) => [k, rel.records(k)]));
export const dataSourceOf = (e) => e.detail?.source || ['chart', 'list', 'table'].map((k) => e.target?.getAttribute?.(`data-ashlar-${k}-source`)).find(Boolean) || '';
export function bindDerivedRefresh(dom, signal, derivedSources, extraEvents, refresh) {
	const on = (type, fn) => dom.addEventListener(type, fn, { signal });
	const busy = () => dom.hasAttribute('data-meridian-demo-reset-busy');
	for (const ev of ['meridian-data:ready', 'meridian-demo-reset:completed', ...extraEvents]) on(ev, refresh);
	for (const ev of ['ashlar-chart:request-data', 'ashlar-list:request-data', 'ashlar-table:request-data']) on(ev, (e) => { if (derivedSources.has(dataSourceOf(e))) refresh(); });
	for (const ev of ['created', 'updated', 'deleted']) on('ashlar-data-store:' + ev, (e) => { if (!busy() && !isTempId(e.detail?.record?.id)) refresh(); });
	on('ashlar-data-store:synced', (e) => { if (!e.detail?.meta?.presenterRefresh && !busy()) refresh(); });
}
