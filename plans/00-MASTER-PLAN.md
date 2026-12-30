# Meridian Operations — Master Implementation Plan (Phases 0–11)

This document serves as the central index and architectural contract for building **Meridian Operations** (`./`) on `@livenetworks/ashlar` v3.0.0 (`Enterprise Edge`, `light` mode, `compact` density), structured for phase-by-phase execution in separate sessions.

---

## 1. Current Status by Phase

| Phase | Name | Status | Detailed Plan |
|---:|---|---|---|
| 0 | Analysis & Architectural Plan | Completed | Approved by user |
| 1 | Application Shell (100% native Ashlar `ui-coordinator` + `Enterprise Edge` without custom JS/CSS patches) | Completed and verified | [index.html](../index.html) |
| 2 | Data Layer (10 stores + 990 records + IndexedDB + Demo Reset) | Completed and verified | [02-data-layer.md](./02-data-layer.md) |
| 3 | Customers (list, CRUD modal, detail, business rules) | Verified including layout, first-frame form and delete protections | [03-customers.md](./03-customers.md) |
| 4 | Products & Product Categories (catalog, SKU, stock) | Verified including catalog/categories CRUD, SKU & category uniqueness, stock states, delete protections and Scenario C historical prices | [04-products.md](./04-products.md) |
| 5 | Orders & Order Items (`repeater`, calculations, historical prices) | Verified including directory cross-field search/filters/sorts, multi-line repeater CRUD, live VAT & receivable calculations (Scenario B), historical unit prices & inactive row preservation (Scenario C), suspended customer & inactive product guards, and payment-linked delete protection | [05-orders.md](./05-orders.md) |
| 6 | Payments (linking, overpayment, `Refunded`) | Verified including native store search/filters/sorts, `/payments?order_id=...#payment-modal` deep link, native options order selector, Customer↔Order alignment, overpayment & Cancelled-order guards, `Pending`/`Failed`/`Refunded` accounting rules, Scenario D live rollups, and reload persistence | [06-payments.md](./06-payments.md) |
| 7 | Employees (directory, manager, detail, workload) | Verified including workforce directory search/filters/sorts, obfuscated contacts, workload progress indicators, manager options & hierarchy cycle guards, 4-tab employee detail with direct reports, delete protections, and reload persistence | [07-employees.md](./07-employees.md) |
| 8 | Projects & Tasks (tasks, task-driven progress, due dates) | Verified including projects directory search/filters/sorts, 75% task-driven progress, date validation guards, 4-tab project detail with team roster & quick task statuses, Scenarios E+F workload sync, delete protections, and reload persistence | [08-projects-and-tasks.md](./08-projects-and-tasks.md) |
| 9 | Dashboard (9 live KPIs + 5 visualizations) | Verified including 9 live store-backed KPIs, paired SVG monthly revenue & collections charts, order & project status breakdowns, ranked top customers, low/out-of-stock alerts, live recent activities, and Scenarios A–F cross-route reactivity | [09-dashboard.md](./09-dashboard.md) |
| 10 | Reports (8 reports over the same IndexedDB data) | Verified including 8 hash-addressable tabs, 1:1 Dashboard decimal parity, isolated leaf search/filter hosts, static/dynamic filters & sorts, Cancelled exclusion, Scenarios C+E live sync, reload persistence, and Demo Reset | [10-reports.md](./10-reports.md) |
| 11 | Final Verification (Scenarios A–F) + cleanup of legacy demos | Part A verified (all 16 routes + * fallback, Scenarios A–F, reload persistence, Demo Reset, desktop/mobile drawer, ashlarDebug audit, and README); Part B pending user confirmation (../ln-ashlar untouched per AGENTS.md) | [11-final-verification-and-cleanup.md](./11-final-verification-and-cleanup.md) |

> **Note on legacy demos:** `demo/admin/` and `demo/landing/` (Presentation) **must remain untouched and functional**. `demo/reactive-showcase/` and `demo/spa/` (+ `demo/docuflow/` if present) are removed **only in Phase 11** after full verification of Meridian Operations.

---

## 2. How to Start a New Session for the Next Phase

Copy the following prompt at the start of a new session (replacing the phase number/file):

```text
Read plans/00-MASTER-PLAN.md and plans/11-final-verification-and-cleanup.md and implement ONLY that phase according to the rules. Upon completion, verify, present a structured report in Macedonian, and stop.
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

1. **Native `api-connector` hydration, store isolation, and persistence across reloads:**
   - An inline `<script type="application/json">` inside `[data-ashlar-data-store]` executes `_commit(..., { reset: true })` on every reload (for SSR pages).
   - **Solution:** The initial 990 records live in 10 separate static JSON files (`data/<entity>.json`). Each `data-coordinator` (`data-ashlar-data-coordinator="<entity>"`, which views bind to via `data-ashlar-table-source="<entity>"` / `data-ashlar-options="<entity>"` / `data-ashlar-stat="<entity>"`) nests an isolated `data-store` (`id="meridian_<entity>"`, `data-ashlar-data-store-stale="never"`) inside Ashlar's fixed `ashlar_data_store` IndexedDB database, alongside `data-ashlar-api-connector` (`data-ashlar-api-base-url="data"`, `data-ashlar-api-path="/<entity>.json"`). On initial boot (`hasCache === false`) the native `data-coordinator` + `api-connector` fetches the JSON files and writes them to `meridian_<entity>`; on `reload` (`hasCache === true` + `stale="never"`) it performs zero network fetches and preserves local changes; and on Demo Reset (`demo-reset.js`), only the 10 `meridian_<entity>` stores and `ashlar-autosave:*:meridian-*` form drafts are reset via CQS events (never calling global `clearAll()`, so co-hosted Ashlar apps on the same origin remain untouched).
2. **Order of `getAll()` vs `setPresenters` (`components/data-store/src/data-store-model.js`):**
   - `filter` → `search` → `sort` execute on the stored IndexedDB records **before** `setPresenters`.
   - Therefore, derived figures/statuses needed for sorting and filtering (`subtotal`, `tax`, `total`, `paid_amount`, `outstanding_amount`, `orders_count`, `total_ordered`, `total_paid`, `open_receivables`, `stock_state`, `progress`, `active_tasks_count`) are updated on the records in IndexedDB via `ashlar-data-coordinator:request-update`, while relational labels (`customer_name`, `category_name`, `product_name`, `manager_name`, `assignee_name`, `order_number`) are resolved dynamically in `setPresenters` so that any rename is immediately reflected everywhere (Scenarios A and C).
3. **Modal panel structure (`theme/components/_modal.scss` line 7):**
   - `@include modal-panel` applies exclusively to `.ashlar-modal > form`. Every `<dialog class="ashlar-modal" data-ashlar-modal>` **must** contain a direct `<form>` child (`method="dialog"` for informational/confirmation modals).
4. **Hash deep-link form population on Edit (`docs/architecture/hash-state.md` Rule 4):**
   - `ui-coordinator` opens `#modal-id:<id>` both on boot and during SPA navigation, while field population is handled by a coordinator listening to `ashlar-modal:open`, reading `hashGet(modal.id)`, fetching the record from the corresponding `data-store`, setting `data-ashlar-modal-mode="edit"`, and calling `window.Ashlar.ashlarFill`.
5. **Two-Tier pure domain models + modular single-purpose Ashlar coordinators (Layer 2):**
   - Pure domain math, payload normalization, monotonic ID high-water marks (preventing reuse of deleted IDs across reloads), and rollup reconcilers live in zero-DOM ESM modules under `models/` (`persistence-model.js`, `catalog-model.js`, `ledger-model.js`, `delivery-model.js`) with standalone unit tests.
   - Thin event-driven `registerComponent` coordinators (`<script type="module">`, scoped strictly to their `this.dom` subtree with zero `document.*` calls and zero `window.*` globals) connect the DOM and stores to those models: `local-persistence.js` (egress mappers, high-water ID allocation, and static `.json` write transport adapter with native `_temp_*` -> `cus-033` id-swap), `relations-coordinator.js` (`setPresenters`), `catalog-rollups.js`, `ledger-rollups.js`, `delivery-rollups.js`, `activity-logger.js`, and `demo-reset.js`. Module CRUD coordinators in Phases 3–8 listen to `ashlar-data-store:created|updated|deleted` to close the modal, clear `autosave`, and display a toast message from an HTML dictionary.
6. **View Transitions in `router.js`:**
   - During headless Chrome testing on `http://meridian-operations.test/`, after clicking an SPA route, wait for `document.getAnimations({ subtree: true }).length === 0` (`~250ms` view-transition) before clicking header overlays.

---

## 5. Unified Data Model (10 Entities, 990 Records)

Ashlar `data-store` uses a single origin-scoped IndexedDB database named `ashlar_data_store` (there is no `data-ashlar-data-store-db` attribute in `VALID_ATTRIBUTES`). To guarantee multi-app isolation on shared origins, every Meridian Object Store is namespaced via `id="meridian_<entity>"` while its parent `<ul data-ashlar-data-coordinator="<entity>">` exposes the clean `<entity>` scope name for views and forms. All primary keys are canonical string IDs (`cus-001`, `ord-001`, etc.) with monotonic high-water allocation so deleted IDs are never reused after reload.

| # | Coordinator Scope | IndexedDB Object Store (`id`) | ID Format | Record Count | Foreign Keys | Persisted Derived Fields (Rollups) | Dynamic `setPresenters` Fields |
|---|---|---|---|---:|---|---|---|
| 1 | `customers` | `meridian_customers` | `cus-001..032` | 32 | — | `orders_count`, `active_orders_count`, `total_ordered`, `total_paid`, `open_receivables` | — |
| 2 | `product_categories` | `meridian_product_categories` | `cat-001..008` | 8 | — | `products_count` | — |
| 3 | `products` | `meridian_products` | `prd-001..085` | 85 | `category_id` → `product_categories` | `stock_state` (`in_stock \| low_stock \| out_of_stock`) | `category_name`, `category_code` |
| 4 | `orders` | `meridian_orders` | `ord-001..120` | 120 | `customer_id` → `customers` | `items_count`, `subtotal`, `tax`, `total`, `paid_amount`, `outstanding_amount`, `refunded_amount`, `payment_status` | `customer_name`, `customer_status` |
| 5 | `order_items` | `meridian_order_items` | `itm-001..420` | 420 | `order_id` → `orders`, `product_id` → `products` | `unit_price` (historical!), `line_total` | `order_number`, `order_status`, `product_name`, `product_sku` |
| 6 | `payments` | `meridian_payments` | `pay-001..090` | 90 | `customer_id` → `customers`, `order_id` → `orders` | — | `customer_name`, `order_number` |
| 7 | `employees` | `meridian_employees` | `emp-001..012` | 12 | `manager_id` → `employees` (nullable) | `active_tasks_count`, `completed_tasks_count`, `overdue_tasks_count`, `projects_count`, `workload_level` | `manager_name` |
| 8 | `projects` | `meridian_projects` | `prj-001..008` | 8 | `customer_id` → `customers`, `manager_id` → `employees` | `tasks_count`, `completed_tasks_count`, `overdue_tasks_count`, `progress` | `customer_name`, `manager_name` |
| 9 | `tasks` | `meridian_tasks` | `tsk-001..065` | 65 | `project_id` → `projects`, `assignee_id` → `employees` (nullable) | `is_overdue` (refreshed against current ISO date) | `project_name`, `assignee_name` |
| 10 | `activity_logs` | `meridian_activity_logs` | `act-001..150` | 150 | `entity_type`, `entity_id`, `actor_employee_id` | — | `actor_name` |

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
