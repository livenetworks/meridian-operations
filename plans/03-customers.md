# Phase 3 — Customers Module (List, CRUD, Detail, Business Rules)

> **Session Scope:** Only **Customers** (`/customers`, `/customers/:id`, `#customer-modal`). Prerequisite: Phase 2 (Data Layer) is completed and verified.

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
   - Empty state for empty search/filter results and `#customer-modal` (`<dialog class="ashlar-modal" data-ashlar-modal id="customer-modal">` with a direct `<form data-ashlar-form="customer-form" data-ashlar-data-coordinator-scope="customers" data-ashlar-validate data-ashlar-autosave="meridian-customer-form">`).
2. **`partials/customers/detail.html` (`/customers/:id`):**
   - Hash-addressable `<section id="customer-tabs" data-ashlar-tabs data-ashlar-tabs-default="overview">`:
     - **Overview:** all 12 core fields (`<time data-ashlar-date>`, `<span data-ashlar-number>`, obfuscated e-mail and phone), KPI cards (`Total Orders Value`, `Total Paid`, `Open Receivables`, `Credit Limit`), and action `<a href="#customer-modal:{{id}}" class="btn">Edit Customer</a>`.
     - **Orders:** table/list of all orders for the customer with direct links to `/orders/:id`.
     - **Payments:** payment history for this customer.
     - **Projects:** linked projects for the customer.
     - **Activity:** recent activity related to the customer.
3. **Business rules coordination (`coordinators/customers-coordinator.js` or a module in `coordinators/`, documented per §9.5):**
   - **Deletion rule (§7):** Before deletion (`ashlar-data-store:before-delete` or `confirm` action on a customer), check whether the customer has linked orders or projects (`orders` / `projects` in IndexedDB). If so, cancel the deletion (`e.preventDefault()`) and show a clear toast message from the HTML dictionary (a customer with no orders, e.g., `cus-032`, may be deleted).
   - **Edit population and saving:** Listens to `ashlar-modal:open` for `#customer-modal` (if `hashGet('customer-modal')` has an `id`, populates the form with `ashlarFill` and sets `data-ashlar-modal-mode="edit"`), and on `ashlar-data-store:created|updated` for `customers` closes the modal, refreshes the detail view (if `/customers/:id` is active), and **refreshes linked presenters** (**Scenario A**).
4. **Tests (`tests/meridian-customers.test.js` + headless Chrome):**
   - Verify creating a new customer, `autosave` persistence, editing via `#customer-modal:<id>`, Scenario A verification (renaming a customer is immediately visible in the list, detail view, and on the `/orders` / `/payments` routes), blocked deletion of a customer with orders (`cus-001`) vs allowed deletion of a customer without orders (`cus-032`), reload persistence, and 0 console errors.
