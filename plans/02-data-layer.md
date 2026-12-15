# Phase 2 — Data Layer (Isolated IndexedDB Stores, Seed JSON, Domain Models, Coordinators, Demo Reset)

> **Session Scope:** Only the local-first data layer, the initial 990 relational records (`data/*.json`), isolated IndexedDB persistence inside `ashlar_data_store`, pure domain rollup models (`models/*.js`), thin event-driven coordinators (`coordinators/*.js`), and Meridian-scoped Demo Reset. **DO NOT implement** UI tables/forms for Customers, Products, Orders, Payments, Employees, Projects, Dashboard, or Reports in this phase.

---

## 1. Mandatory MCP Consultation Before Work

Before modifying code, consult `ln-ashlar` MCP (`version: "next"`):
- `get_component` and `get_markup`: `data-store`, `data-coordinator`, `autosave`, `persist`, `core`, `modal`, `toast`
- `get_doctrine`: `data-layer`, `data-flow`, `write-workflow`, `reactive-architecture`, `coordinator-authoring`, `custom-coordinator`, `js-component-model`

---

## 2. IndexedDB Architecture & Multi-App Isolation Contract

1. **Fixed IndexedDB Database (`ashlar_data_store`):**
   - In `@livenetworks/ashlar` v3, `data-store` always opens the fixed origin-level database `ashlar_data_store` and names each Object Store after the store element's `id`. Attributes such as `data-ashlar-data-store-db` or `data-ashlar-data-store-name` **do not exist** in `VALID_ATTRIBUTES`.
2. **Decoupled Coordinator Scope vs. Namespaced Store ID:**
   - Every entity pairs `<ul data-ashlar-data-coordinator="<entity>" data-ashlar-data-coordinator-mapper="<entity>" id="<entity>-coordinator" hidden>` with a child `<li data-ashlar-data-store id="meridian_<entity>" data-ashlar-data-store-stale="never" ...>` and `<li data-ashlar-api-connector data-ashlar-api-base-url="data" data-ashlar-api-path="/<entity>.json">`.
   - Views, options, stats, and forms bind to the clean coordinator scope (`<entity>`), while IndexedDB Object Stores and `_meta` entries are strictly isolated under `meridian_<entity>`.
3. **Meridian-Scoped Demo Reset & Autosave Cleanup (No Global `clearAll()`):**
   - `window.Ashlar.ashlarDataStore.clearAll()` wipes **every** Object Store in `ashlar_data_store` across the origin and is therefore **forbidden** in Meridian.
   - Demo Reset operates strictly via CQS events (`ashlar-data-store:request-bulk-delete` + `ashlar-data-store:request-force-sync`) on the 10 `[data-ashlar-data-store]` elements inside `#meridian-shell`, and purges only `meridian:id-seq` and `ashlar-autosave:{pathname}:meridian-*` keys in `localStorage`.

---

## 3. Architecture & File Responsibilities

### A. Static Seed Files (`data/<entity>.json` + `scripts/generate-seed.mjs`)
- 10 static JSON files hydrated natively by `api-connector` on cold boot (`hasCache === false`) and during Demo Reset, totaling **990 mathematically consistent records**:
  - `customers.json`: **32** (`cus-001`..`cus-032`) — includes `cus-001` (14 orders), `cus-002` (multiple unpaid orders), `cus-003` (`Suspended`), `cus-004` (high credit limit), `cus-032` (0 orders).
  - `product_categories.json`: **8** (`cat-001`..`cat-008`).
  - `products.json`: **85** (`prd-001`..`prd-085`) — includes `in_stock`, `low_stock`, `out_of_stock`, `Inactive`, and `Discontinued` products.
  - `orders.json`: **120** (`ord-001`..`ord-120`) — includes `ord-001` (12 line items), unpaid, partial, paid, `Pending`, `Completed`, and `Cancelled` orders.
  - `order_items.json`: **420** (`itm-001`..`itm-420`) — preserves historical `unit_price`.
  - `payments.json`: **90** (`pay-001`..`pay-090`) — `Completed`, `Pending`, `Failed`, `Refunded`.
  - `employees.json`: **12** (`emp-001`..`emp-012`) — acyclic `manager_id` hierarchy, idle through overloaded workloads.
  - `projects.json`: **8** (`prj-001`..`prj-008`) — includes `prj-001` (exact 75% progress), overdue project, 100% completed project, and `On Hold` project.
  - `tasks.json`: **65** (`tsk-001`..`tsk-065`).
  - `activity_logs.json`: **150** (`act-001`..`act-150`).

### B. Pure Stateless Domain Models (`models/*.js` — Zero DOM / Zero IndexedDB)
1. **[models/persistence-model.js](../models/persistence-model.js):** `meridian_<entity>` store-ID mapping, numeric/integer coercion (`coercePayload`), entity default records (`createDefaults`), monotonic ID high-water mark calculation across active records + `activity_logs` + persisted `meridian:id-seq` (`computeEntityMaxSeq`), and `isMeridianAutosaveKey`.
2. **[models/catalog-model.js](../models/catalog-model.js):** `computeStockState` and `reconcileCatalogRollups` (`products.stock_state`, `product_categories.products_count`).
3. **[models/ledger-model.js](../models/ledger-model.js):** `round2`, `computeLineTotal`, `computeOrderFinancials` (subtotal, 18% VAT, discounts, partial payments, refunds, cancelled-order receivables exclusion, overpayment clamping, zero-total status), `computeCustomerBalance`, and `reconcileLedgerRollups`.
4. **[models/delivery-model.js](../models/delivery-model.js):** `isTaskOverdue`, `calculateProjectProgress`, `computeWorkloadLevel`, `calculateEmployeeWorkload`, and `reconcileDeliveryRollups`.

### C. Seven Thin Layer-2 Coordinators (`coordinators/*.js`, `<script type="module">`)
All coordinators register via `registerComponent` with typed `ATTRIBUTES` (`attrSpec` + `defineAttrs`), implement `prototype.destroy()`, document all 5 points of §9.5, and scope strictly to `this.dom` (zero `document.*` queries, zero `window.Meridian*` globals, zero hardcoded UI text):
1. **[coordinators/local-persistence.js](../coordinators/local-persistence.js)** (`#meridian-data-layer[data-meridian-local-persistence]`): Registers egress mappers, synchronizes monotonic ID high-water marks so deleted IDs are never reused after reload, and adapts outbound `ashlar-api-connector:request-create|update|delete|bulk-delete|query` events on static hosting while leaving `request-sync` to native `api-connector`.
2. **[coordinators/relations-coordinator.js](../coordinators/relations-coordinator.js)** (`#meridian-data-layer[data-meridian-relations]`): Maintains lookup `Map`s and attaches cross-store `setPresenters` (`customer_name`, `category_name`, `product_name`, `order_number`, `manager_name`, `project_name`, `assignee_name`, `actor_name`), cascading presenter refreshes on upstream edits without denormalizing IndexedDB records.
3. **[coordinators/catalog-rollups.js](../coordinators/catalog-rollups.js)** (`#meridian-catalog-domain[data-meridian-catalog-rollups]`): Event wrapper applying `reconcileCatalogRollups` patches via `ashlar-data-coordinator:request-update`.
4. **[coordinators/ledger-rollups.js](../coordinators/ledger-rollups.js)** (`#meridian-ledger-domain[data-meridian-ledger-rollups]`): Event wrapper applying `reconcileLedgerRollups` patches via `ashlar-data-coordinator:request-update`.
5. **[coordinators/delivery-rollups.js](../coordinators/delivery-rollups.js)** (`#meridian-delivery-domain[data-meridian-delivery-rollups]`): Event wrapper applying `reconcileDeliveryRollups` patches via `ashlar-data-coordinator:request-update`.
6. **[coordinators/activity-logger.js](../coordinators/activity-logger.js)** (`#meridian-data-layer[data-meridian-activity-logger]`): Appends audit entries to `activity_logs` from the HTML dictionary whenever authored business fields change (ignoring derived rollup updates).
7. **[coordinators/demo-reset.js](../coordinators/demo-reset.js)** (`#meridian-shell[data-meridian-demo-reset]`): Mediates `#reset-demo-modal` confirmation, resets only the 10 `meridian_*` stores via CQS events (`request-bulk-delete` + `request-force-sync`), clears only Meridian autosave drafts and `meridian:id-seq`, closes the modal, and enqueues a dictionary toast.

---

## 4. Phase 2 Verification Suite

1. `npm run build` — syncs `@livenetworks/ashlar/dist` and compiles SCSS with 0 raw hex colors.
2. `npm test` — executes:
   - `tests/meridian-shell.test.js` (`VALID_ATTRIBUTES` and shell structure),
   - `tests/meridian-models.test.js` (pure unit tests for financial, catalog, delivery, ID high-water mark, and autosave-isolation models),
   - `tests/meridian-data-layer.test.js` (990 seed records, 0 orphan FKs, §6 scenarios, accounting identities, and `fake-indexeddb` persistence).
3. `npm run test:headless` (`node tests/headless-phase2.mjs`) — headless Chromium (`puppeteer-core`) integration verification against the live HTTP server covering:
   - Native `api-connector` hydration of all 10 `meridian_*` Object Stores (990 records),
   - Cross-store `setPresenters` and `#system-info-modal` live `data-ashlar-stat` counters,
   - CRUD + native `_temp_*` → `cus-033` ID swap + Catalog/Ledger/Delivery rollups + Activity Logger,
   - Non-reuse of deleted IDs across reload (`cus-033` deleted → reload → next create allocates `cus-034`),
   - Reload persistence (`0` `.json` network fetches on reload),
   - Isolated Demo Reset preserving co-hosted foreign Object Stores in `ashlar_data_store` and foreign `ashlar-autosave:` drafts in `localStorage`, with `0` HTTP errors, `0` `console.error`, and `0` `pageerror`.
