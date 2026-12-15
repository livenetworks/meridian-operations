/**
 * Meridian Operations — Pure Catalog Rollups Model
 *
 * Stateless functions for product stock-state classification and per-category product counts.
 * Zero DOM, Ashlar, or IndexedDB dependencies.
 */

function isTempId(id) {
	return String(id || '').startsWith('_temp_');
}

export function computeStockState(stockQty, minStockQty) {
	const qty = Math.max(0, Math.trunc(Number(stockQty) || 0));
	const minQty = Math.max(0, Math.trunc(Number(minStockQty) || 0));
	if (qty === 0) return 'out_of_stock';
	if (qty <= minQty) return 'low_stock';
	return 'in_stock';
}

export function reconcileCatalogRollups(products = [], categories = []) {
	const counts = new Map();
	const productPatches = [];
	const categoryPatches = [];

	for (const prd of products) {
		if (!prd || prd.id == null || isTempId(prd.id)) continue;
		counts.set(prd.category_id, (counts.get(prd.category_id) || 0) + 1);
		const stock_state = computeStockState(prd.stock_qty, prd.min_stock_qty);
		if (prd.stock_state !== stock_state) {
			productPatches.push({ id: prd.id, data: { stock_state } });
		}
	}

	for (const cat of categories) {
		if (!cat || cat.id == null || isTempId(cat.id)) continue;
		const products_count = counts.get(cat.id) || 0;
		if (cat.products_count !== products_count) {
			categoryPatches.push({ id: cat.id, data: { products_count } });
		}
	}

	return { productPatches, categoryPatches };
}
