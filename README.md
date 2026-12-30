# Meridian Operations — Ashlar Reference Demo Application

> **Meridian Operations** is a reference **Enterprise Operations Management System** built on **[Ashlar (`@livenetworks/ashlar` `^3.5.0`)](https://ashlar.software/)** ([`livenetworks/ln-ashlar`](https://github.com/livenetworks/ln-ashlar)) demonstrating how multi-module, relational B2B software is authored with a DOM-first Three-Layer architecture — zero SPA JavaScript frameworks, zero virtual DOM, zero `createElement`/`innerHTML` UI builders, and zero hardcoded display text in JavaScript.

---

## Architecture Overview (`Enterprise Edge` · `Light` · `Compact`)

1. **Layer 1 — Semantic HTML & Ashlar Components (`index.html`, `partials/`):**
   - Persistent app shell (`data-ashlar-route-keep` header, sidebar, notifications, system dialogs) and SPA outlet (`#app-outlet`) driven by native `ui-coordinator`, `router`, and `include`.
   - Declarative UI primitives: `table`, `list`, `chart`, `tabs`, `modal`, `form`, `validate`, `autosave`, `repeater`, `options`, `search`, `filter`, `sort`, `toggle`, `dropdown`, `popover`, `confirm`, `progress`, `circular-progress`, `toast`, `obfuscator`, `empty-state`, `number`, `date`, `time`, and `debug`.
   - Authored HTML dictionaries (`<ul hidden><li data-meridian-dict="...">`) supply all user-facing toast, validation, and activity log messages (read via `models/messages.js`), alongside `Intl` formatting for numbers and dates.
2. **Layer 2 — Two-Tier Pure Models & Thin §9.5 Coordinators (`models/`, `coordinators/`):**
   - Pure stateless domain math, payload coercion, validation rules, rollup reconcilers, and analytics snapshots live in zero-DOM ES modules under `models/`.
   - Thin event-driven `registerComponent` coordinators under `coordinators/` enforce Command & Query Separation (`ashlar-data-coordinator:request-*`), scoped strictly to `this.dom` (zero `document.*` access, zero global singletons).
3. **Layer 3 — Token-Driven SCSS (`scss/`):**
   - Built on `@use 'theme/config/mixins' as *;` and Ashlar CSS tokens with zero raw hex color values in property declarations.

---

## Application Routes & Compound `#hash` State

`index.html` declares **35 route templates**: 4 keep-region shell templates, 14 route-scoped overlay templates, and **16 application routes + `*` not-found fallback**:

| Route | View / Purpose | Key `#hash` & Query Deep-Links |
|---|---|---|
| `/` | Operations Dashboard (9 live KPIs, 2 SVG monthly charts, order/project breakdowns, Top 8 customers, low-stock alerts, recent activity) | — |
| `/customers` | Customer directory (search, country/status filters, sort, CRUD) | `#customer-modal`, `#customer-modal:cus-001`, `#customers-search`, `#customers-country`, `#customers-status`, `#customers-sort` |
| `/customers/:id` | Customer detail (KPIs, profile, 5 tabs) | `#customer-tabs:overview\|orders\|payments\|projects\|activity` |
| `/products` | Product catalog & categories tabs (CRUD, uniqueness, stock state) | `#products-tabs:catalog\|categories`, `#product-modal:prd-001`, `#category-modal:cat-001`, `#products-category` |
| `/products/:id` | Product detail (pricing/margin KPIs, order history, activity) | `#product-tabs:overview\|orders\|activity` |
| `/orders` | Orders directory (cross-field search, filters, sorts, delete guard) | `#orders-search`, `#orders-customer`, `#orders-status`, `#orders-sort` |
| `/orders/new` | Shared order editor with `repeater` line items & live VAT totals | `data-ashlar-autosave="meridian-order-form"` |
| `/orders/:id` | Order detail (financial KPIs, quick status actions, line items, payments, activity) | `#order-tabs:items\|payments\|activity` |
| `/orders/:id/edit` | Edit existing order preserving historical `unit_price` & inactive products | `data-ashlar-autosave="meridian-order-form"` |
| `/payments` | Payments ledger (search, status/method filters, sorts, CRUD) | `/payments?order_id=ord-001#payment-modal`, `#payment-modal:pay-001` |
| `/payments/:id` | Payment detail (balance KPIs, quick `Completed` / `Refunded`, order history, activity) | `#payment-tabs:overview\|history\|activity` |
| `/projects` | Projects directory (task-driven progress bars, overdue badges, filters, sorts) | `#project-modal`, `#project-modal:prj-001`, `#projects-search`, `#projects-status`, `#projects-sort` |
| `/projects/:id` | Project detail (circular progress ring, quick statuses, tasks, team roster, activity) | `#project-tabs:tasks\|team\|overview\|activity`, `#task-modal:tsk-008` |
| `/employees` | Employees directory (obfuscated contacts, workload bars, filters, sorts) | `#employee-modal`, `#employee-modal:emp-001`, `#employees-department` |
| `/employees/:id` | Employee detail (workload KPIs, manager hierarchy, direct reports, tasks, projects) | `#employee-tabs:tasks\|projects\|reports\|activity` |
| `/reports` | 8 live cross-store reports with Dashboard 1:1 decimal parity | `#reports-tabs:monthly-sales\|customer-sales\|product-sales\|receivables\|order-status\|project-status\|employee-workload\|low-stock` |
| `*` | Not-found fallback (`partials/not-found.html`) | — |

Forms use `data-ashlar-autosave` for route-scoped drafts, public `mailto:`/`tel:` links use `data-ashlar-obfuscator`, single-item destructive/status actions use Two-Element `data-ashlar-confirm`, and high-impact Demo Reset uses `#reset-demo-modal`.

---

## Unified Local-First Data Model (10 IndexedDB Stores · 990 Seed Records)

All stores reside inside Ashlar's origin-scoped `ashlar_data_store` IndexedDB database, namespaced as `meridian_<entity>` for multi-app isolation. Initial seed records live in static `data/<entity>.json` files fetched once on cold boot by native `api-connector`; with `data-ashlar-data-store-stale="never"`, subsequent reloads perform **0 network fetches** and preserve all local changes. Canonical string IDs advance monotonically via `localStorage` (`meridian:id-seq`) so deleted IDs are never reused across reloads.

| Coordinator Scope | IndexedDB Store ID | ID Format | Seed Count | Foreign Keys | Persisted Derived Fields (Rollups) | Dynamic `setPresenters` Fields |
|---|---|---|---:|---|---|---|
| `customers` | `meridian_customers` | `cus-001..032` | 32 | — | `orders_count`, `active_orders_count`, `total_ordered`, `total_paid`, `open_receivables` | — |
| `product_categories` | `meridian_product_categories` | `cat-001..008` | 8 | — | `products_count` | — |
| `products` | `meridian_products` | `prd-001..085` | 85 | `category_id` → `product_categories` | `stock_state` (`in_stock \| low_stock \| out_of_stock`) | `category_name`, `category_code`, `unit_margin`, `margin_pct` |
| `orders` | `meridian_orders` | `ord-001..120` | 120 | `customer_id` → `customers` | `items_count`, `subtotal`, `tax`, `total`, `paid_amount`, `refunded_amount`, `outstanding_amount`, `payment_status` | `customer_name`, `customer_status` |
| `order_items` | `meridian_order_items` | `itm-001..420` | 420 | `order_id` → `orders`, `product_id` → `products` | `unit_price` (historical), `line_total` | `order_number`, `order_status`, `product_name`, `product_sku` |
| `payments` | `meridian_payments` | `pay-001..090` | 90 | `customer_id` → `customers`, `order_id` → `orders` | — | `customer_name`, `order_number` |
| `employees` | `meridian_employees` | `emp-001..012` | 12 | `manager_id` → `employees` (nullable) | `active_tasks_count`, `completed_tasks_count`, `overdue_tasks_count`, `projects_count`, `workload_level` | `manager_name` |
| `projects` | `meridian_projects` | `prj-001..008` | 8 | `customer_id` → `customers`, `manager_id` → `employees` | `tasks_count`, `completed_tasks_count`, `overdue_tasks_count`, `progress` | `customer_name`, `manager_name` |
| `tasks` | `meridian_tasks` | `tsk-001..065` | 65 | `project_id` → `projects`, `assignee_id` → `employees` (nullable) | `is_overdue` | `project_name`, `assignee_name` |
| `activity_logs` | `meridian_activity_logs` | `act-001..150` | 150 | `entity_type`, `entity_id`, `actor_employee_id` | — | `actor_name` |

---

## Key Business Rules (§7) & Cross-Module Reactivity (Scenarios A–F)

- **Relational Delete Guards:** Deleting a customer with orders/projects, a category with products, a product referenced in `order_items`, an order with payments, an employee managing projects/tasks/reports, or a project with tasks is blocked in capture phase before any IndexedDB write.
- **Uniqueness & Integrity:** Unique product SKU, category name/code, order number, and payment number; employee self-management & reporting cycle prevention; project/task `due_date >= start_date` guards; `tasks.completed_at` lifecycle stamping.
- **Commercial & Ledger Rules:** 18% VAT (`subtotal`, `tax`, `total`), `Cancelled` orders excluded from financial KPIs and receivables, `Suspended` customers blocked from order approval/completion, `Inactive` products excluded from new order lines while preserved on historical edits, payment overpayment blocked against `computeOrderAvailableToPay` (`Completed` payments only), and `Pending`/`Failed`/`Refunded` excluded from collected funds.
- **Scenarios A–F Live Reactivity:**
  - **A (Customer):** Renaming/updating a customer immediately refreshes Customers, Customer detail, Orders, Payments, Projects, Dashboard, and Reports.
  - **B (Order):** Editing order line items/quantities recalculates `subtotal`, `tax`, `total`, `outstanding_amount`, customer balances, Dashboard, and Reports without reload.
  - **C (Product):** Changing a product name/price updates catalog views and `/orders/new` defaults while preserving historical `unit_price` on existing `order_items`.
  - **D (Payment):** Creating, editing, refunding, or deleting payments reconciles order/customer balances, Dashboard, and Reports live.
  - **E (Tasks):** Reassigning or updating task status recalculates `project.progress`, overdue counters, and `employee.workload_level` across Projects, Employees, Dashboard, and Reports.
  - **F (Cross-Route & Reload):** All mutations persist locally in IndexedDB and survive both SPA navigation and full browser reloads with `0` network fetches.

---

## Pure Models (`models/`) & §9.5 Coordinators (`coordinators/`)

- **Pure Domain Models (`models/*.js` — zero DOM/window/IndexedDB):** `_shared.js`, `persistence-model.js`, `catalog-model.js`, `ledger-model.js`, `delivery-model.js`, `analytics-model.js`, `reports-model.js`, `messages.js`.
- **Shared Coordinator Helpers:** `_rollup-runner.js`, `_ui-helpers.js`.
- **15 Registered Layer-2 Coordinators (`coordinators/*.js`, each documented with §9.5 points 1–5):**
  - *Data & Domain:* `local-persistence.js` (egress mappers, capture-phase store `request-create|update` payload coercion, monotonic ID allocation, static JSON write adapter), `relations-coordinator.js` (`setPresenters`, delete/hierarchy/date guards, `tasks.completed_at`), `catalog-rollups.js`, `ledger-rollups.js`, `delivery-rollups.js`, `activity-logger.js`, `demo-reset.js`.
  - *Module UI:* `customers-coordinator.js`, `products-coordinator.js`, `orders-coordinator.js`, `payments-coordinator.js`, `employees-coordinator.js`, `projects-coordinator.js`, `dashboard-coordinator.js`, `reports-coordinator.js`.

---

## Origin-Isolated Demo Reset (`#reset-demo-modal`)

Opening `#reset-demo-modal` (header **Reset Demo** or System Status modal) triggers `demo-reset.js`, which clears and force-syncs **only** the 10 `meridian_*` IndexedDB stores plus `meridian:id-seq` and `ashlar-autosave:*:meridian-*` form drafts. It never calls global `clearAll()`, so co-hosted Ashlar applications sharing the same origin remain untouched.

---

## Installation, Build, Server & Verification Commands

Prerequisites: [Node.js](https://nodejs.org/) v20+ and Chrome or Edge for headless browser verification (`puppeteer-core`).

```bash
# Install dependencies (pulls @livenetworks/ashlar ^3.5.0 from npm)
npm install

# Copy Ashlar dist assets, compile scss/main.scss -> dist/app.css, and sync public/ for static deploy (wrangler.jsonc)
npm run build

# Start local Node HTTP server with SPA fallback
npm start
# -> http://127.0.0.1:3000/

# Run all unit & architectural audit tests (55 tests)
npm test

# Run the unified Phase 11 end-to-end headless Chromium verification (all routes, Scenarios A-F, mobile drawer, Reset, 0 warnings/errors)
npm run test:final

# Run the complete sequential headless Chromium suite (Phases 2 through 11)
npm run test:headless

# Run individual module headless suites
npm run test:customers
npm run test:products
npm run test:orders
npm run test:payments
npm run test:employees
npm run test:projects
npm run test:dashboard
npm run test:reports
```

---

## Project Structure

```text
meridian-operations/
├── index.html               # Persistent SPA shell, 10 data coordinators & 35 route templates
├── partials/                # External HTML partials (shell, 8 modules, not-found)
├── data/                    # 10 static JSON seed datasets (990 relational records)
├── models/                  # 8 pure stateless domain & analytics models (zero DOM/IDB)
├── coordinators/            # 15 §9.5 registered Ashlar coordinators + 2 shared helpers
├── scss/                    # Enterprise Edge token-driven styles (zero raw hex colors)
├── assets/                  # Favicons and static assets
├── dist/                    # Built Ashlar + app CSS/JS bundles
├── public/                  # Synced static deployment bundle (wrangler.jsonc)
├── tests/                   # 55 unit/audit tests + Phases 2–11 headless Chromium suites
├── plans/                   # Master plan & phase specifications (Phases 0–11)
├── build.mjs                # Dist asset copy, SCSS build & public/ sync
├── server.mjs               # Static HTTP server with SPA deep-link fallback
└── package.json
```

---

## License

Reference demo application for [@livenetworks/ashlar](https://github.com/livenetworks/ln-ashlar) (GPL-3.0-or-later).
