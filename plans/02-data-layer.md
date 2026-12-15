# Phase 2 — Data Layer (Stores, Seed Data, Coordinators, IndexedDB, Demo Reset)

> **Session Scope:** Only the data layer, the initial 990 relational records, IndexedDB persistence, business synchronization, and global Demo Reset. **DO NOT implement** UI tables/forms for Customers, Products, Orders, Payments, Employees, Projects, Dashboard, or Reports in this phase.

---

## 1. Mandatory MCP Consultation Before Work

Before modifying code, read via `ln-ashlar` MCP (`version: "next"`):
- `get_component` and `get_markup`: `data-store`, `data-coordinator`, `modal`, `toast`
- `get_doctrine`: `data-layer`, `data-flow`, `write-workflow`, `reactive-architecture`, `coordinator-authoring`

---

## 2. Files to Create / Modify

1. **[index.html](../index.html)** — Outside `#app-outlet` (permanently mounted for the full SPA lifecycle):
   - 10 `<div data-ashlar-data-coordinator="<entity>" id="<entity>-coordinator">` containers each nesting `<div data-ashlar-data-store id="<entity>" data-ashlar-data-store-db="meridian-operations-v1" data-ashlar-data-store-name="<entity>" data-ashlar-data-store-stale="never"></div>` for:
     `customers`, `product_categories`, `products`, `orders`, `order_items`, `payments`, `employees`, `projects`, `tasks`, `activity_logs`.
   - Inert template for seed data: `<template id="meridian-seed-data" data-ashlar-include="data/seed-data.html"></template>` (outside every `data-store`!).
   - Include `<script src="coordinators/data-engine.js" defer></script>` immediately after `dist/ashlar.iife.js`.
2. **[data/seed-data.html](../data/seed-data.html)** (and optionally a `scripts/generate-seed.mjs` script for deterministic generation and mathematical verification):
   - Contains 10 `<script type="application/json" data-meridian-seed="<entity>">` blocks with a total of **990 linked records**:
     - `customers`: **32** (`cus-001`..`cus-032`)
     - `product_categories`: **8** (`cat-001`..`cat-008`)
     - `products`: **85** (`prd-001`..`prd-085`)
     - `orders`: **120** (`ord-001`..`ord-120`)
     - `order_items`: **420** (`itm-001`..`itm-420`)
     - `payments`: **90** (`pay-001`..`pay-090`)
     - `employees`: **12** (`emp-001`..`emp-012`)
     - `projects`: **8** (`prj-001`..`prj-008`)
     - `tasks`: **65** (`tsk-001`..`tsk-065`)
     - `activity_logs`: **150** (`act-001`..`act-150`)
   - **Mandatory specific scenarios from §6 in the seed data:**
     - **Customers:** a customer with exactly 14 orders (`cus-001`); a customer with multiple unpaid orders (`cus-002`); a customer with status `Suspended` (`cus-003`); a customer with a high credit limit (`cus-004`); a customer with 0 orders (`cus-032`).
     - **Orders:** an order with exactly 12 line items (`ord-001`); a partially paid order; a fully paid order; an unpaid order; `Pending`, `Completed`, and `Cancelled` orders.
     - **Products:** low-stock products (`0 < stock_qty <= min_stock_qty`), out-of-stock products (`stock_qty === 0`), a high-selling-price product, `Inactive` and `Discontinued` products.
     - **Projects:** an active project with exactly **75% progress** (e.g., 6 of 8 tasks `Completed`, `prj-001`); an overdue project (`due_date` in the past with incomplete tasks); a `Completed` project (100% completed tasks); an `On Hold` project.
     - **Employees:** an employee with multiple active tasks; an employee with no assigned tasks (`0`); an employee with a mix of completed and active tasks.
   - All derived fields in the seed (`subtotal`, `tax`, `total`, `paid_amount`, `outstanding_amount`, `orders_count`, `total_ordered`, `total_paid`, `open_receivables`, `stock_state`, `progress`, `active_tasks_count`) must **100% mathematically match** the line items, payments, and tasks.
3. **[coordinators/data-engine.js](../coordinators/data-engine.js)** (IIFE, documented per §9.5):
   - **Problem:** Maintains initial IndexedDB hydration without overwriting changes on reload, wires relational `setPresenters` across the 10 stores, computes rollups (`subtotal`/`tax`/`total`/`paid`/`outstanding`, `customer` balances, `project.progress`, `employee` workload, `product.stock_state`), enforces shared business rules (§7), records `activity_logs`, and executes an atomic Demo Reset.
   - **Mechanics:**
     - Listens to `ashlar-data-store:initialized`: if `!e.detail.hasCache`, parses the corresponding JSON block from `document.getElementById('meridian-seed-data').content` and dispatches `ashlar-data-store:request-apply-sync` with `{ records, deletedIds: [], syncedAt }`.
     - Registers `setPresenters` on relational coordinators (e.g., `products` receives `category_name`; `orders` receives `customer_name`, `customer_status`; `order_items` receives `order_number`, `product_name`, `product_sku`; `payments` receives `customer_name`, `order_number`; `employees` receives `manager_name`; `projects` receives `customer_name`, `manager_name`; `tasks` receives `project_name`, `assignee_name`; `activity_logs` receives `actor_name`).
     - Via batch reaction to `ashlar-data-store:created|updated|deleted`, refreshes dependent tables/lists (e.g., a change to `customers` re-evaluates `orders`, `payments`, `projects`) and updates rollups via `ashlar-data-coordinator:request-update`.
     - Listens to `submit` on `#reset-demo-modal form`: calls `window.Ashlar.ashlarDataStore.clearAll()`, repopulates all 10 stores with the initial 990 records via `request-apply-sync`, logs an activity/toast from the HTML dictionary (`buildDict`), and closes the modal (`ashlar-modal:request-close`).
     - Exposes only the helper read-only/domain CQS surface on `window.MeridianData` (no private store, strictly reading via `dataStore.getAll` / `getById` and mutating strictly via `ashlar-data-coordinator:request-*`).
4. **[partials/shell/notifications.html](../partials/shell/notifications.html) & [partials/shell/header.html](../partials/shell/header.html):**
   - Add an HTML dictionary (`<ul id="meridian-data-dict" hidden><li data-meridian-dict="...">...</li></ul>`) for system/reset/validation toast messages (**Zero JS Display Text**).
   - Add `<dialog class="ashlar-modal" data-ashlar-modal id="reset-demo-modal">` (with a direct `<form method="dialog">` — a high-risk operation, so it must use a modal rather than inline `confirm`!) and `<a href="#reset-demo-modal">` in the header/System Status modal; in `#system-info-modal`, add an overview of the record count per store.
5. **`tests/meridian-data-layer.test.js`:**
   - Unit + `fake-indexeddb` tests for all 990 records, referential integrity (0 orphans), presence of all scenarios from §6, mathematical consistency, persistence, and full Demo Reset.

---

## 3. Phase 2 Verification (Before Stopping)

1. `node --test tests/meridian-shell.test.js tests/meridian-data-layer.test.js` — all tests must pass.
2. `npm run sync:schemas:check` and `VALID_ATTRIBUTES` validation on all new HTML attributes.
3. **Headless Chrome verification on `http://meridian-operations.test/`:**
   - Verify that all 10 stores initialize and contain a total of 990 records in IndexedDB (`32, 8, 85, 120, 420, 90, 12, 8, 65, 150`).
   - Update a record via the official `ashlar-data-coordinator:request-update`, run `page.reload()`, and confirm the change is persisted in IndexedDB (not overwritten by the seed).
   - Open `#reset-demo-modal`, confirm Reset, run `page.reload()`, and confirm all 10 stores are restored to the exact 990 initial records, with 0 `console.error` and 0 `pageerror`.
4. Present a report in Macedonian and **stop**.
