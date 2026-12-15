# Phase 6 — Payments Module

> **Session Scope:** **Payments** (`/payments`, `/payments/:id`, `#payment-modal`).

---

## 1. Mandatory MCP Consultation Before Work

Via `ln-ashlar` MCP (`version: "next"`):
- `get_component` and `get_markup`: `table`, `table-coordinator`, `options`, `form`, `validate`, `autosave`, `modal`, `confirm`, `tabs`, `date`, `number`, `status-badge`, `empty-state`.

---

## 2. Data Fields (§4.5)

- **Fields:** `id`, `payment_number` (required, unique), `customer_id` (required → `customers`), `order_id` (required → `orders`), `payment_date`, `amount` (`> 0`), `method` (`Bank Transfer | Cash | Card`), `status` (`Pending | Completed | Failed | Refunded`), `reference_number`, `notes`.

---

## 3. Accounting Logic and Business Rules (§7)

The following rules must apply strictly and consistently across the UI, coordinator, and relational rollups:

1. **Valid amount:** `amount > 0` is mandatory.
2. **Customer ↔ Order consistency:** Selecting `order_id` binds and aligns `customer_id === order.customer_id`.
3. **Which payments count toward collected funds (`paid_amount`):**
   - `Completed`: contributes in full to `order.paid_amount`.
   - `Pending` and `Failed`: contribute `0` to `order.paid_amount` and to `Collected Funds`!
   - `Refunded`: contributes `0` to net `order.paid_amount` (if a previously `Completed` payment is marked `Refunded`, the order's net `paid_amount` decreases by that amount, restoring `outstanding_amount = total - paid_amount` so the customer once again has an open receivable; at the same time, the order's `refunded_amount` records the refunded amount for visibility). A `Cancelled` order is forbidden from accepting new `Completed` payments.
4. **Overpayment Guard:**
   - When a payment is `Completed` (or is being created with status `Completed` / `Pending`), its amount must not exceed the remaining balance (`available_to_pay = order.total - other_completed_payments_sum`).
   - When editing an existing payment (`id`), checking the maximum excludes that same payment's previous `Completed` amount so legitimate edits to date/notes or partial amount adjustments are not blocked.
5. **Reactivity on create, edit, refund, or delete (Scenario D):**
   - Every mutation on `payments` immediately recalculates `order.paid_amount`, `order.outstanding_amount`, `order.refunded_amount` and `customer.total_paid`, `customer.open_receivables`.

---

## 4. Implementation

1. **`partials/payments/index.html` (`/payments`):**
   - Payments table (`payment_number`, customer, order, date, amount, method, status, reference), hash-addressable search, filters by `status` (`Pending`, `Completed`, `Failed`, `Refunded`) and `method` (`Bank Transfer`, `Cash`, `Card`), sorting by date and amount.
   - `#payment-modal` (`<dialog class="ashlar-modal" data-ashlar-modal id="payment-modal">` with `autosave="meridian-payment-form"` and `validate`): order selector (optionally pre-filtered by remaining balance), amount, method, status, date, reference.
   - Two-Element `data-ashlar-confirm` for deleting a payment (with automatic refresh of the order and customer balances!).
2. **`partials/payments/detail.html` (`/payments/:id`):**
   - Full transaction overview, direct links to the customer (`/customers/{{customer_id}}`) and order (`/orders/{{order_id}}` displaying current `total`, `paid_amount`, `outstanding_amount`), quick actions to change status (`Mark Completed`, `Mark Refunded`), and payment history for the same order.
3. **`coordinators/payments-coordinator.js` (documented per §9.5):**
   - Enforces the `amount > 0` check, `customer_id` alignment, overpayment guard (`ashlar-validate:set-custom` + toast from dictionary), and on `created|updated|deleted` refreshes `orders`, `customers`, and active detail/list views.
4. **Tests (`tests/meridian-payments.test.js` + headless Chrome):**
   - Partial and full payment, blocking overpayment (`amount > outstanding`), verifying that `Pending` and `Failed` do not reduce `outstanding_amount`, transitioning to `Refunded`, and deleting a payment (Scenario D).
