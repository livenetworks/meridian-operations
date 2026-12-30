/**
 * Meridian Operations — Pure Shared Model Helpers
 * Stateless primitives shared across domain models. Zero DOM, Ashlar, or IndexedDB dependencies.
 */
export const isTempId = (id) => String(id || '').startsWith('_temp_');
export const todayIso = () => new Date().toISOString().slice(0, 10);

export const round2 = (n) => {
	const v = Number(n);
	return Number.isFinite(v) ? Math.round((v + Number.EPSILON) * 100) / 100 : 0;
};

export const isBlank = (v) => v === '' || v == null || (typeof v === 'string' && !v.trim());

export const liveRecords = (list) => (list || []).filter((r) => r && r.id != null && !isTempId(r.id));

export const liveIdSet = (list) => new Set(liveRecords(list).map((r) => String(r.id)));

export const hasChanged = (rec, patch) => Object.keys(patch).some((k) => rec[k] !== patch[k]);
