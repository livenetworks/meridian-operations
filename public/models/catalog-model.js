/**
 * Meridian Operations — Pure Catalog Rollups Model
 * Stateless functions for catalog uniqueness, margins, stock state, and category counts.
 */
import { round2, liveRecords } from './_shared.js';

export const PRODUCT_TONE = Object.freeze({ Active: 'success', Inactive: 'neutral', Discontinued: 'error' });
export const STOCK_TONE = Object.freeze({ in_stock: 'success', low_stock: 'warning', out_of_stock: 'error' });

export const normalizeCatalogKey = (value) => String(value ?? '').trim().toLowerCase();

function hasDuplicateField(list, field, value, excludeId = '') {
	const key = normalizeCatalogKey(value);
	if (!key) return false;
	const excluded = String(excludeId ?? '');
	return liveRecords(list).some((rec) => String(rec.id) !== excluded && normalizeCatalogKey(rec[field]) === key);
}

export const hasDuplicateSku = (products = [], sku = '', excludeId = '') => hasDuplicateField(products, 'sku', sku, excludeId);
export const hasDuplicateCategoryName = (categories = [], name = '', excludeId = '') => hasDuplicateField(categories, 'name', name, excludeId);
export const hasDuplicateCategoryCode = (categories = [], code = '', excludeId = '') => hasDuplicateField(categories, 'code', code, excludeId);

export function computeProductMargin(salePrice, costPrice) {
	const sale = round2(Number(salePrice) || 0);
	const cost = round2(Number(costPrice) || 0);
	const unit_margin = round2(sale - cost);
	return { unit_margin, margin_pct: sale > 0 ? round2((unit_margin / sale) * 100) : 0 };
}

export function computeStockState(stockQty, minStockQty) {
	const qty = Math.max(0, Math.trunc(Number(stockQty) || 0));
	const minQty = Math.max(0, Math.trunc(Number(minStockQty) || 0));
	return qty === 0 ? 'out_of_stock' : (qty <= minQty ? 'low_stock' : 'in_stock');
}

export function reconcileCatalogRollups(products = [], categories = []) {
	const counts = new Map();
	const productPatches = [];
	const categoryPatches = [];
	for (const prd of liveRecords(products)) {
		counts.set(prd.category_id, (counts.get(prd.category_id) || 0) + 1);
		const stock_state = computeStockState(prd.stock_qty, prd.min_stock_qty);
		if (prd.stock_state !== stock_state) productPatches.push({ id: prd.id, data: { stock_state } });
	}
	for (const cat of liveRecords(categories)) {
		const products_count = counts.get(cat.id) || 0;
		if (cat.products_count !== products_count) categoryPatches.push({ id: cat.id, data: { products_count } });
	}
	return { productPatches, categoryPatches };
}
