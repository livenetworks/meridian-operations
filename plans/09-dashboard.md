# Phase 9 — Dashboard

> **Session Scope:** Complete **Dashboard** (`/`) based **exclusively** on real data from the 10 IndexedDB stores. No hardcoded KPI numbers or separate dataset!

---

## 1. Mandatory MCP Consultation Before Work

Via `ln-ashlar` MCP (`version: "next"`):
- `get_component` and `get_markup`: `stat`, `stat-card`, `chart`, `list`, `table`, `progress`, `circular-progress`, `number`, `date`, `time`, `empty-state`.

---

## 2. Mandatory KPI Values and Calculations (§4.1)

All 9 KPI metrics must be calculated in real time from the stores and react immediately to changes in other modules (Scenarios A–F):

1. **Total Customers:** `customers.length` (with a subtitle showing how many are `Active` / `Suspended`).
2. **Total Orders:** `orders.length` (showing how many are non-cancelled active orders).
3. **Total Order Value:** sum of `order.total` for all orders with `status !== 'Cancelled'` (§7).
4. **Collected Funds:** sum of `payment.amount` for all payments with `status === 'Completed'` (or equivalent net `order.paid_amount` for active orders; the figure must match Reports!).
5. **Unpaid Receivables:** sum of `order.outstanding_amount` for all orders with `status !== 'Cancelled' && order.outstanding_amount > 0`.
6. **Active Projects:** count of projects with `status === 'Active'`.
7. **Completed Tasks:** count of tasks with `status === 'Completed'`.
8. **Overdue Tasks:** count of tasks with `status !== 'Completed' && due_date < today`.
9. **Recent Activities:** the latest N entries from `activity_logs` sorted by `created_at DESC` with user context (`actor_name`) and a direct link to the corresponding entity (`/customers/:id`, `/orders/:id`, `/projects/:id`, etc.).

---

## 3. Mandatory 5 Visualizations (§4.1)

1. **Monthly Revenue:** `data-ashlar-chart` (line/bar chart) of monthly sum of `order.total` (`status !== 'Cancelled'`), compared or alongside collections (`Completed` payments).
2. **Orders by Status:** `data-ashlar-chart` / breakdown by `Draft`, `Pending`, `Approved`, `Processing`, `Completed`, `Cancelled`.
3. **Projects by Status:** `data-ashlar-chart` / progress by `Planning`, `Active`, `On Hold`, `Completed`, `Cancelled`.
4. **Top Customers:** ranked table/list (Top 5–8 customers by net value of non-cancelled orders + open receivables + link `/customers/:id`).
5. **Low-Stock & Out-of-Stock Products:** list/table of products where `stock_qty <= min_stock_qty` (with indicator for `stock_qty === 0` out of stock and `stock_qty > 0` low stock + link `/products/:id`).

---

## 4. Implementation and Tests

1. **`partials/dashboard/index.html`:** Semantic `<section>` cards, Ashlar `.stat-card` grid, `[data-ashlar-chart]` containers with corresponding `<template data-ashlar-template="...">` lists/tables and `<ul hidden>` dictionary.
2. **`coordinators/dashboard-coordinator.js` (§9.5 documented):**
   - Reads from the 10 stores (CQS), computes aggregates (shared pure aggregation logic in a small helper without duplicating with Reports), and pushes them via Ashlar `ashlar-stat:request-*` / `ashlar-chart:set-data` / `fill()` when `#app-outlet` mounts Dashboard or when a store emits a change.
3. **`tests/meridian-dashboard.test.js` + headless Chrome:**
   - Confirm that every KPI on `/` mathematically matches the raw IndexedDB records (customers = 32, orders, total value excluding `Cancelled`, collected, receivables, active projects, completed/overdue tasks).
   - Modify an order, payment, product, or task on another route, return to `/`, and confirm that Dashboard KPI numbers and Top Customers / Low Stock lists refresh immediately without reload (Scenarios A–F).
