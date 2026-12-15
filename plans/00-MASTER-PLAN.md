# Meridian Operations — Master Implementation Plan (Phases 0–11)

This document serves as the central index and architectural contract for building **Meridian Operations** (`./`) on `@livenetworks/ashlar` v3.0.0 (`Enterprise Edge`, `light` mode, `compact` density), structured for phase-by-phase execution in separate sessions.

---

## 1. Current Status by Phase

| Phase | Name | Status | Detailed Plan |
|---:|---|---|---|
| 0 | Analysis & Architectural Plan | Completed | Approved by user |
| 1 | Application Shell (100% native Ashlar `ui-coordinator` + `Enterprise Edge` without custom JS/CSS patches) | Completed and verified | [index.html](../index.html) |
| 2 | Data Layer (10 stores + 990 records + IndexedDB + Demo Reset) | Completed and verified | [02-data-layer.md](./02-data-layer.md) |
| 3 | Customers (list, CRUD modal, detail, business rules) | Next | [03-customers.md](./03-customers.md) |
| 4 | Products & Product Categories (catalog, SKU, stock) | Planned | [04-products.md](./04-products.md) |
| 5 | Orders & Order Items (`repeater`, calculations, historical prices) | Planned | [05-orders.md](./05-orders.md) |
| 6 | Payments (linking, overpayment, `Refunded`) | Planned | [06-payments.md](./06-payments.md) |
| 7 | Employees (directory, manager, detail, workload) | Planned | [07-employees.md](./07-employees.md) |
| 8 | Projects & Tasks (tasks, task-driven progress, due dates) | Planned | [08-projects-and-tasks.md](./08-projects-and-tasks.md) |
| 9 | Dashboard (9 live KPIs + 5 visualizations) | Planned | [09-dashboard.md](./09-dashboard.md) |
| 10 | Reports (8 reports over the same IndexedDB data) | Planned | [10-reports.md](./10-reports.md) |
| 11 | Final Verification (Scenarios A–F) + cleanup of legacy demos | Planned | [11-final-verification-and-cleanup.md](./11-final-verification-and-cleanup.md) |

> **Note on legacy demos:** `demo/admin/` and `demo/landing/` (Presentation) **must remain untouched and functional**. `demo/reactive-showcase/` and `demo/spa/` (+ `demo/docuflow/` if present) are removed **only in Phase 11** after full verification of Meridian Operations.

---

## 2. How to Start a New Session for the Next Phase

Copy the following prompt at the start of a new session (replacing the phase number/file):

```text
Read plans/00-MASTER-PLAN.md and plans/02-data-layer.md and implement ONLY that phase according to the rules. Upon completion, verify, present a structured report in Macedonian, and stop.
```

---

## 3. Mandatory Rules for Every Session (§2, §9, §10, §14)

1. **Strictly module by module / phase by phase:**
   - Never implement multiple phases at once.
   - Upon completing a phase, always present in Macedonian: what was implemented, which Ashlar components were used, which MCP documentation was consulted, which tests and headless Chrome checks were executed, and what issues remain — then **stop and wait for explicit confirmation**.
2. **Mandatory consultation of `ln-ashlar` MCP before every UI module:**
   - Before writing HTML/JS, call `get_component`, `get_markup`, `get_attribute`, `get_events`, and `get_doctrine` (`version: "next"`) on `ln-ashlar` MCP.
   - Never invent non-existent components, `data-ashlar-*` attributes, events, or methods. Every `data-ashlar-*` attribute must exist in `components/debug/src/generated-attributes.js` (`VALID_ATTRIBUTES`).
3. **DOM-first philosophy and minimal custom JavaScript:**
   - Do not create a custom router, store, template renderer, or `createElement` UI builder — HTML structures live in `<template data-ashlar-template="...">` + `fill()` / `table` / `list`.
   - Every custom coordinator is a small event-driven IIFE module, without private UI rendering, without direct calls to mutation methods (`el.ashlar*.update()`, etc.), adheres to CQS (`ashlar-data-coordinator:request-*` and `setAttribute` for mutations; reads are allowed), and must document the 5 points from §9.5 in its header comment.
   - **Zero Display Text in JS:** Hardcoded UI text (toasts, status labels, errors) in JS is forbidden. All translatable text lives in HTML via `<ul hidden><li data-ashlar-*-dict="key">...</li></ul>` (`buildDict`) or uses `Intl`.
4. **URL Hash and UX wherever possible:**
   - `#modal-id` / `#modal-id:<id>` for modals, `#tabs-id:<panel>` for tabs, `data-ashlar-hash` for search/filter/sort in tables, `data-ashlar-autosave` for forms.
   - Public e-mail and phone contacts in views/templates are protected with `data-ashlar-obfuscator`.
   - Single-item low-risk actions use `data-ashlar-confirm` (Two-Element Mode: `data-ashlar-confirm-idle` / `data-ashlar-confirm-active`), while high-risk or bulk actions (e.g., Demo Reset) use `modal`.
5. **Design System and SCSS (`Enterprise Edge`):**
   - Light theme, compact density, **zero raw hex colors** (`#fff`, `#000`, etc. are forbidden), exclusively Ashlar design tokens and mixins (`@use '../../../theme/config/mixins' as *;`).
   - Generic classes (`.section-card`, `.meta-grid`, `.badge`) for styling, `#id` for unique layout rules; no invented feature-prefixed classes and no modifying global Ashlar files solely for the needs of the demo.

---

## 4. Key Technical Facts About Ashlar (Verified in Source Code)

These 6 facts have been verified directly in the Ashlar source code and must be respected across all phases:

1. **Native `api-connector` hydration with persistence across reloads:**
   - An inline `<script type="application/json">` inside `[data-ashlar-data-store]` executes `_commit(..., { reset: true })` on every reload (for SSR pages).
   - **Solution:** The initial 990 records live in 10 separate static JSON files (`data/<entity>.json`). Each `data-coordinator` nests a `data-store` (`data-ashlar-data-store-stale="never"`) and `data-ashlar-api-connector` (`data-ashlar-api-base-url="data"`, `data-ashlar-api-path="/<entity>.json"`). On initial boot (`hasCache === false`) and on Demo Reset (`clearAll()` + `request-force-sync`), the native `data-coordinator` + `api-connector` fetches the JSON files and writes them to IndexedDB, while on `reload` (`hasCache === true` + `stale="never"`) it performs no network fetch and preserves local changes!
2. **Order of `getAll()` vs `setPresenters` (`components/data-store/src/data-store-model.js`):**
   - `filter` → `search` → `sort` execute on the stored IndexedDB records **before** `setPresenters`.
   - Therefore, derived figures/statuses needed for sorting and filtering (`subtotal`, `tax`, `total`, `paid_amount`, `outstanding_amount`, `orders_count`, `total_ordered`, `total_paid`, `open_receivables`, `stock_state`, `progress`, `active_tasks_count`) are updated on the records in IndexedDB via `ashlar-data-coordinator:request-update`, while relational labels (`customer_name`, `category_name`, `product_name`, `manager_name`, `assignee_name`, `order_number`) are resolved dynamically in `setPresenters` so that any rename is immediately reflected everywhere (Scenarios A and C).
3. **Modal panel structure (`theme/components/_modal.scss` line 7):**
   - `@include modal-panel` applies exclusively to `.ashlar-modal > form`. Every `<dialog class="ashlar-modal" data-ashlar-modal>` **must** contain a direct `<form>` child (`method="dialog"` for informational/confirmation modals).
4. **Hash deep-link form population on Edit (`docs/architecture/hash-state.md` Rule 4):**
   - `ui-coordinator` opens `#modal-id:<id>` both on boot and during SPA navigation, while field population is handled by a coordinator listening to `ashlar-modal:open`, reading `hashGet(modal.id)`, fetching the record from the corresponding `data-store`, setting `data-ashlar-modal-mode="edit"`, and calling `window.Ashlar.ashlarFill`.
5. **Modular single-purpose Ashlar coordinators (Layer 2):**
   - Instead of a single monolithic data script file, the data layer is split into 7 small `registerComponent` coordinators scoped strictly to their `this.dom` subtree (no `document.*` calls and no `window.*` globals): `local-persistence.js` (egress mappers and adapter for local CRUD records to static `.json` connectors with native `_temp_*` -> `cus-033` id-swap), `relations-coordinator.js` (`setPresenters`), `catalog-rollups.js`, `ledger-rollups.js`, `delivery-rollups.js`, `activity-logger.js`, and `demo-reset.js`. Module CRUD coordinators in Phases 3–8 listen to `ashlar-data-store:created|updated|deleted` to close the modal, clear `autosave`, and display a toast message from an HTML dictionary.
6. **View Transitions in `router.js`:**
   - During headless Chrome testing on `http://meridian-operations.test/`, after clicking an SPA route, wait for `document.getAnimations({ subtree: true }).length === 0` (`~250ms` view-transition) before clicking header overlays.

---

## 5. Unified Data Model (10 Entities, 990 Records)

Database: `data-ashlar-data-store-db="meridian-operations-v1"`. All primary keys are string IDs for 100% consistency with URL routes (`/customers/cus-001`, `/orders/ord-001`, etc.).

| # | Store / Scope | ID Format | Record Count | Foreign Keys | Persisted Derived Fields (Rollups) | Dynamic `setPresenters` Fields |
|---|---|---|---:|---|---|---|
| 1 | `customers` | `cus-001..032` | 32 | — | `orders_count`, `total_ordered`, `total_paid`, `open_receivables` | — |
| 2 | `product_categories` | `cat-001..008` | 8 | — | `products_count` | — |
| 3 | `products` | `prd-001..085` | 85 | `category_id` → `product_categories` | `stock_state` (`in_stock \| low_stock \| out_of_stock`) | `category_name`, `category_code` |
| 4 | `orders` | `ord-001..120` | 120 | `customer_id` → `customers` | `items_count`, `subtotal`, `tax`, `total`, `paid_amount`, `outstanding_amount`, `refunded_amount` | `customer_name`, `customer_status` |
| 5 | `order_items` | `itm-001..420` | 420 | `order_id` → `orders`, `product_id` → `products` | `unit_price` (historical!), `line_total` | `order_number`, `product_name`, `product_sku` |
| 6 | `payments` | `pay-001..090` | 90 | `customer_id` → `customers`, `order_id` → `orders` | — | `customer_name`, `order_number` |
| 7 | `employees` | `emp-001..012` | 12 | `manager_id` → `employees` (nullable) | `active_tasks_count`, `completed_tasks_count`, `projects_count`, `workload_level` | `manager_name` |
| 8 | `projects` | `prj-001..008` | 8 | `customer_id` → `customers`, `manager_id` → `employees` | `tasks_count`, `completed_tasks_count`, `overdue_tasks_count`, `progress` | `customer_name`, `manager_name` |
| 9 | `tasks` | `tsk-001..065` | 65 | `project_id` → `projects`, `assignee_id` → `employees` (nullable) | `is_overdue` (also refreshed against current date) | `project_name`, `assignee_name` |
| 10 | `activity_logs` | `act-001..150` | 150 | `entity_type`, `entity_id`, `actor_employee_id` | — | `actor_name` |

---

## 6. Cross-Module Reactivity Matrix (Scenarios A–F)

| Scenario | User Action | What Must Update Automatically (Without Reload) |
|---|---|---|
| **A — Customer** | Change customer name/status | Customers list, Customer detail, Orders (list + detail), Payments, Projects, Dashboard (Top Customers), Reports |
| **B — Order** | Add/edit/delete line item or quantity | `order.subtotal`, `order.tax`, `order.total`, `order.paid_amount`, `order.outstanding_amount`, `customer.*`, Dashboard, Reports |
| **C — Product** | Change product name or `sale_price` | Product catalog, Product detail, new Order Items pick up the new price; **existing Order Items preserve their historical `unit_price`** (while `product_name` updates via presenter) |
| **D — Payment** | Create, edit, `Refunded`, or delete payment | `order.paid_amount`, `order.outstanding_amount`, `customer.total_paid`, `customer.open_receivables`, Dashboard, Reports |
| **E — Tasks** | Change task status / assignee / due date | `project.progress`, `project.completed_tasks_count`, `project.tasks_count`, `employee.active_tasks_count`, `employee.workload_level`, Dashboard, Reports |
| **F — Cross-route** | Modify data on one route, navigate to another | All views read the same persistent IndexedDB stores and receive fresh data/presenters without page reload |
