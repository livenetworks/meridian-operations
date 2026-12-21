# Phase 3 — Customers Module (List, CRUD, Detail, Business Rules)

> **Session Scope:** Only **Customers** (`/customers`, `/customers/:id`, `#customer-modal`). Prerequisite: Phase 2 (Data Layer) is completed and verified.

### Execution and acceptance plan

1. Run the existing build, unit tests and Phase 2 browser checks against an isolated database. Check the Ashlar `next` contracts against the installed library before changing the UI.
2. Connect the directory to the existing `customers` scope. Verify the 32 initial accounts, combined search, status and country filters, sorting, counts, empty state and hash restoration after reload. Measure the toolbar, visible column headers and footer before and after scrolling at desktop, tablet and phone widths. Repeat with one and zero results.
3. Share one create/edit dialog across the two routes. Verify that opening the modal populates the right record and focuses the form. Check invalid email and negative credit, draft recovery, successful creation, direct edit links, switching accounts, Back/Forward and an aborted write. A previous draft must never overwrite a deep-linked edit record.
4. Populate all five detail panels from the selected account. Compare the four financial figures and related records with stored data. Check navigation by link, direct URL, missing accounts and reloading an active tab.
5. Verify that linked orders **or** projects prevent deletion, including a project-only test case. Test single and mixed bulk commands outside the Customers UI. Check that a confirmed deletion of an unlinked account survives a reload.
6. Test Scenario A without reloading. Check the visible directory and detail page, then read the updated customer name through the existing order, payment and project presenters on their routes. Those routes remain shells until their own phases.
7. Run the full regression suite, inspect desktop and narrow layouts, and report any errors or unverified behavior before advancing the phase index.

---

## 1. Mandatory MCP Consultation Before Work

Via `ln-ashlar` MCP (`version: "next"`):
- `get_component` and `get_markup`: `table`, `table-coordinator`, `search`, `filter`, `sort`, `form`, `validate`, `autosave`, `modal`, `confirm`, `tabs`, `fill`, `number`, `date`, `obfuscator`, `empty-state`, `modal-crud`.

---

## 2. Data Fields (§4.2)

- **Fields:** `company_name` (required), `contact_person` (required), `email` (required, email validation; `data-ashlar-obfuscator` in views), `phone` (`data-ashlar-obfuscator` in views), `address`, `city`, `country`, `tax_id`, `status` (`Active | Inactive | Suspended`), `credit_limit` (`>= 0`), `registered_at`, `notes`.
- **Computed fields for display/table/sorting:** `orders_count`, `total_ordered`, `total_paid`, `open_receivables` (computed from the customer's orders and payments, where `Cancelled` orders are excluded from `total_ordered` / receivables).

---

## 3. Implementation (HTML-first + Minimal Coordination)

1. **`partials/customers/index.html`:**
   - `.page-header` with title, short description, and `<a href="#customer-modal" class="btn">New Customer</a>`.
   - Toolbar with `data-ashlar-search` (`data-ashlar-hash` for preserving search state), `data-ashlar-filter` by `status` (`Active`, `Inactive`, `Suspended`) and `country` (in a popover with `data-ashlar-hash`), and counters (`[data-ashlar-table-filtered]`, `[data-ashlar-table-total]`).
   - `table[data-ashlar-table]` wired with `data-ashlar-table-coordinator` to the `customers` store, with sorting by company, status, credit limit, order count, total ordered value, and open receivables (`data-ashlar-hash`), pagination/virtualization if supported by the configuration, `<template data-ashlar-template="...">` row with obfuscated `mailto:`/`tel:`, link to `/customers/{{id}}`, `#customer-modal:{{id}}` Edit link, and Two-Element `data-ashlar-confirm` for Delete.
   - Keep the table coordinator last in the outlet. The toolbar, table and footer are direct siblings inside the Ashlar table host. Keep row, country option and empty templates inside that host so Enterprise Edge controls the scroll area. Use `customers` as the source, coordinator name and coordinator element ID so native Clear reaches the correct query.
2. **`partials/customers/detail.html` (`/customers/:id`):**
   - Hash-addressable `<section id="customer-tabs" data-ashlar-tabs data-ashlar-tabs-default="overview">`:
     - **Overview:** all 12 core fields (`<time data-ashlar-date>`, `<span data-ashlar-number>`, obfuscated e-mail and phone), KPI cards (`Total Orders Value`, `Total Paid`, `Open Receivables`, `Credit Limit`), and action `<a href="#customer-modal:{{id}}" class="btn">Edit Customer</a>`.
     - **Orders:** table/list of all orders for the customer with direct links to `/orders/:id`.
     - **Payments:** payment history for this customer.
     - **Projects:** linked projects for the customer.
     - **Activity:** recent activity related to the customer.
3. **Shared UI and coordination**
   - Mount `partials/customers/shared.html` in the auxiliary `customer-overlays` route target only for the two Customers routes. Its single dialog owns a direct form with a single heading (`<span>` mode toggles) and `data-ashlar-autoresize` notes. The contact template and the module's `data-meridian-dict` entries live in the same fragment. The notifications region owns only toast markup.
   - Render the directory with `data-ashlar-table` (row delete via `data-ashlar-table-row-action="delete"` + Two-Element `data-ashlar-confirm` inside semantic `<menu>`) and the detail view with `data-ashlar-list="customer-detail" data-ashlar-list-source="customers"` (with `-empty` and `-empty-filtered` templates).
   - Populate `#customer-modal` on `ashlar-modal:open` (and on `hashchange` while open) using `ashlarFill()`. Guard `ashlar-autosave:before-restore` so a New Customer draft never overwrites a deep-linked edit record. Use `data-meridian-customers-directory` only to pre-seed URL-hashed country filter checkboxes before `ashlar-filter` boots.
   - Let Ashlar handle query execution, table/list refresh, form intake, validation, autosave, and focus. Supply detail and related filters on `ashlar-list:request-data` / `ashlar-table:request-data` from `router.current().params.id`. Clear `#customers` directory query attributes on `ashlar-router:before-navigate`.
   - The existing relations coordinator checks orders and projects in capture before Ashlar accepts a single or bulk customer deletion. Reject the entire request if any customer is linked or the indexes are unavailable. The explicit full Demo Reset remains a separate store operation. The UI listens for `meridian-customers:delete-rejected` and supplies feedback from HTML.
4. **Tests (`tests/meridian-customers.test.js` + headless Chrome):**
   - Verify creating a new customer, `autosave` persistence, editing via `#customer-modal:<id>`, Scenario A verification (renaming a customer is immediately visible in the list, detail view, and on the `/orders` / `/payments` routes), blocked deletion of a customer with orders (`cus-001`) vs allowed deletion of a customer without orders (`cus-032`), reload persistence, and 0 console errors.
