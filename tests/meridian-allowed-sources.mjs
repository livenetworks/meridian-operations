import { ENTITIES } from '../models/persistence-model.js';

export const DERIVED_VIRTUAL_SOURCES = Object.freeze([
	'dashboard-low-stock',
	'dashboard-monthly-sales',
	'dashboard-order-status',
	'dashboard-project-status',
	'dashboard-top-customers',
	'project-team',
	'report-customer-sales-source',
	'report-employee-workload-source',
	'report-low-stock-source',
	'report-monthly-sales-source',
	'report-order-status-source',
	'report-product-sales-source',
	'report-project-status-breakdown',
	'report-project-status-source',
	'report-receivables-source'
]);

export const ALLOWED_DATA_SOURCES = new Set([...ENTITIES, ...DERIVED_VIRTUAL_SOURCES]);
