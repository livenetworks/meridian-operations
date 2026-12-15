# Phase 10 — Reports Module

> **Session Scope:** All 8 **Reports** (`/reports`, `#reports-tabs`) calculated directly on the same IndexedDB stores as Dashboard and the other modules.

---

## 1. Mandatory MCP Consultation Before Work

Via `ln-ashlar` MCP (`version: "next"`):
- `get_component` and `get_markup`: `tabs`, `chart`, `table`, `filter`, `sort`, `stat`, `number`, `date`, `progress`, `empty-state`.

---

## 2. Mandatory 8 Reports (§4.8)

Each report lives in a hash-addressable tab inside `<section id="reports-tabs" data-ashlar-tabs data-ashlar-tabs-default="monthly-sales">`, with an overview table + summary KPI cards + visualization (`data-ashlar-chart`) where appropriate and period/status filter:

1. **Monthly Sales (`#reports-tabs:monthly-sales`):** months (`YYYY-MM`), order count, `Subtotal`, `Tax`, `Total Sales`, `Collected`, `Outstanding` (**strictly excluding `Cancelled` orders** per §7!).
2. **Customer Sales (`#reports-tabs:customer-sales`):** customer (link to `/customers/:id`), status, active order count, `Total Sales`, `Paid`, `Open Receivables`, `% of Total Sales`.
3. **Product Sales (`#reports-tabs:product-sales`):** product (`/products/:id`), SKU, category, units sold (`sum(quantity)` from `order_items` whose order is not `Cancelled`), **revenue calculated from historical `order_items.line_total`**, average selling price, and current stock.
4. **Unpaid Receivables (`#reports-tabs:receivables`):** open orders (`status !== 'Cancelled' && outstanding_amount > 0`) grouped/sorted by debt amount and overdue age, with customer, `Total`, `Paid`, `Outstanding`.
5. **Order Status (`#reports-tabs:order-status`):** breakdown by status (`Draft`, `Pending`, `Approved`, `Processing`, `Completed`, `Cancelled`): order count, `%` share, total value, collected.
6. **Project Status (`#reports-tabs:project-status`):** breakdown by project and status (`Planning`, `Active`, `On Hold`, `Completed`, `Cancelled`): customer, manager, total budget, actual progress, overdue projects/tasks.
7. **Employee Workload (`#reports-tabs:employee-workload`):** each employee (`/employees/:id`), department, status, managed projects, `Active Tasks` (non-completed only!), `Overdue Tasks`, `Completed Tasks`, `Workload Level` (`progress` indicator).
8. **Low-Stock Products (`#reports-tabs:low-stock`):** products with `stock_qty <= min_stock_qty`, split with a clear label for `Out of Stock` (`stock_qty === 0`) and `Low Stock` (`stock_qty <= min_stock_qty`), replenishment deficit (`max(0, min_stock_qty - stock_qty)`), cost price, and estimated replenishment cost.

---

## 3. Architectural Consistency and Verification

1. **Single Source of Truth:** Reports use the same aggregation calculations and the same 10 stores as Dashboard (total sales in *Monthly Sales*, *Customer Sales*, and *Product Sales* excluding `Cancelled` must match *Total Order Value* / *Sales Subtotal* on Dashboard to the decimal!).
2. **`coordinators/reports-coordinator.js` (§9.5 documented):** On mounting `/reports`, on filter change, or on store mutation while `/reports` is open, updates all 8 sections via `template` + `fill` / `ashlar-table:set-data` / `ashlar-chart:set-data`.
3. **Tests (`tests/meridian-reports.test.js` + headless Chrome):**
   - Verify 1:1 consistency between Dashboard KPI totals and Reports sums.
   - Verify exclusion of `Cancelled` orders from sales reports, changing a task's status (Scenario E → immediately updated *Employee Workload* and *Project Status*), and URL hash navigation across all 8 tabs (`#reports-tabs:low-stock`, etc.) on direct load.
