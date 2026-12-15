# Phase 11 — Final Verification and Cleanup of Legacy Demos

> **Session Scope:** Full end-to-end verification of Meridian Operations (all routes, all 10 entities, all §7 business rules, all Scenarios A–F, IndexedDB, Reset, responsive, console, JS minimality), documentation ([README.md](../README.md)), and **only after 100% successful verification** — removal of the legacy `Reactive Workspace` and `DocuFlow / SPA` demos. `Admin` and `Presentation` remain untouched and functional.

---

## Part A — End-to-End Verification of Meridian Operations (before any deletion)

1. **Verification of all routes (direct open + SPA navigation + Back/Forward + `#hash`):**
   - `/` (Dashboard)
   - `/customers` and `/customers/cus-001`
   - `/products` and `/products/prd-001`
   - `/orders`, `/orders/new`, `/orders/ord-001`, `/orders/ord-001/edit`
   - `/payments` and `/payments/pay-001`
   - `/projects` and `/projects/prj-001`
   - `/employees` and `/employees/emp-001`
   - `/reports` (+ all `#reports-tabs:...` tabs)
   - `*` → `partials/not-found.html`
2. **Verification of all 6 reactivity scenarios (Scenarios A–F):**
   - **A:** Change customer name → immediately visible in Customers, Customer detail, Orders, Payments, Projects, Dashboard, and Reports.
   - **B:** Edit order line item/quantity → updated `Subtotal`, `Tax`, `Total`, `Paid`, `Outstanding`, `Customer balance`, Dashboard, and Reports.
   - **C:** Change product name/price → name refreshes everywhere, **historical `unit_price` in already-created orders remains preserved**.
   - **D:** Create/edit/`Refunded`/delete payment → updated `Order paid/outstanding`, `Customer open receivables`, Dashboard, and Reports (while `Pending`/`Failed` are not counted as collected; overpayment is blocked).
   - **E:** Change task status/assignee → updated `project.progress`, active/overdue tasks, `employee.workload`, Dashboard, and Reports.
   - **F:** All of the above changes survive navigating across routes without reload and `page.reload()` via IndexedDB.
3. **Verification of Demo Reset:**
   - After modifications across modules, execute `#reset-demo-modal` Reset → all 10 stores return to the consistent 990 initial records and remain in the initial state after reload.
4. **Technical and Visual Audit:**
   - Responsive check on desktop (`1440×900`) and mobile (`390×844` — sidebar drawer + scrim).
   - `0` `console.error`, `0` `console.warn` from `[data-ashlar-debug]` (`verifyDOM`), `0` `pageerror`, `0` failed HTTP requests.
   - Verify every `data-ashlar-*` attribute is in `VALID_ATTRIBUTES`, zero raw hex colors in SCSS, all custom coordinators are small IIFE mediators without their own store/router/DOM renderer.
   - Write [README.md](../README.md) for `./` (architecture, routes, 10 entities, rules, §9.5 coordinators, and reset).

---

## Part B — Removal of the Legacy Reactive Workspace and DocuFlow / SPA Demos

> **Condition:** Start Part B **only** after all checks in Part A pass 100%!

1. Check all existing references with `Select-String` (for `reactive-showcase`, `demo/spa`, `docuflow`) before deletion.
2. In the adjacent `../ln-ashlar`, remove:
   - `../ln-ashlar/demo/reactive-showcase/`
   - `demo/spa/` (and `demo/docuflow/` if any remnants exist).
3. Update references and routes:
   - [package.json](../../ln-ashlar/package.json): remove `build:demo-spa` and `build:demo-reactive` from `build:demos` (keep `build:demo-index`, `build:demo-admin`, `build:demo-landing`, `build:demo-meridian`).
   - [demo/index.html](../../ln-ashlar/demo/index.html): remove the cards for Reactive Workspace and DocuFlow / SPA (Admin, Presentation, and Meridian Operations remain), then run `npm run build:demo-index`.
   - [server.ts](../../ln-ashlar/server.ts), [worker.ts](../../ln-ashlar/worker.ts), [worker.test.ts](../../ln-ashlar/worker.test.ts), and tests that referenced the removed demos.
   - Verify `demo/admin/` and `demo/landing/` are **completely untouched and functional** (`npm run build:demos`).
4. **Final Verification Suite:**
   - `npm test`
   - `npm run lint:server`
   - `npm run test:server`
   - `npm run build:demos`
   - `npm run check:doc-links`
   - Headless Chrome smoke check on `/`, `/admin/`, `/landing/` (Presentation), and `/`.
5. Present a final Macedonian report on the complete application and completed cleanup.
