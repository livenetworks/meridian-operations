# Phase 5 — Orders & Order Items Module

> **Session Scope:** **Orders** and **Order Items** (`/orders`, `/orders/new`, `/orders/:id`, `/orders/:id/edit`).

---

## 1. Mandatory MCP Consultation Before Work

Via `ln-ashlar` MCP (`version: "next"`):
- `get_component` and `get_markup`: `repeater`, `options`, `form`, `validate`, `autosave`, `table`, `table-coordinator`, `tabs`, `modal`, `confirm`, `date`, `number`, `stat`, `empty-state`.

---

## 2. Data Fields (§4.4)

- **Orders (`orders`):** `id`, `order_number` (required, unique), `customer_id` (required → `customers`), `created_at`, `expected_delivery_at`, `status` (`Draft | Pending | Approved | Processing | Completed | Cancelled`), `items_count`, `subtotal`, `tax`, `total`, `paid_amount`, `outstanding_amount`, `notes`.
- **Order Items (`order_items`):** `id`, `order_id` → `orders`, `product_id` → `products`, `quantity` (`> 0`), `unit_price` (historical selling price captured when creating/adding the line item), `discount_pct` (`0–100`), `line_total` (`quantity * unit_price * (1 - discount_pct / 100)`).

---

## 3. Implementation

1. **`partials/orders/index.html` (`/orders`):**
   - Orders list (`table` + `table-coordinator` bound to the `orders` store), search by order number and customer, filters by `status` (`Draft`, `Pending`, `Approved`, `Processing`, `Completed`, `Cancelled`) and customer/payment status (`Unpaid`, `Partial`, `Paid`) with hash persistence, sorting by date, `total`, `outstanding_amount`.
   - Primary action `<a href="/orders/new" class="btn">New Order</a>`.
2. **`partials/orders/form.html` (`/orders/new` and `/orders/:id/edit`):**
   - Single shared form with `data-ashlar-validate` and `data-ashlar-autosave="meridian-order-form"`.
   - Customer selector (`<select name="customer_id" data-ashlar-options="customers">`), delivery date, status, and notes.
   - Dynamic line items using the official Ashlar **`repeater`** (`data-ashlar-repeater="order_items"`, `min="1"`): each row has a product (`<select>` with only `Active` products when adding a new line item; already saved line items preserve and display the existing product even if it later became `Inactive`), quantity (`> 0`), `unit_price` (auto-populated from `product.sale_price` when selecting a product for a **new** line item), discount `%` (`0–100`), and line total.
   - Live summary of `Subtotal`, `Tax` (e.g., 18% of `subtotal`), `Total`, `Paid Amount`, `Outstanding Amount`.
3. **`partials/orders/detail.html` (`/orders/:id`):**
   - `.page-header` with order number, status, actions: **Edit Order** (`/orders/{{id}}/edit`), quick action **Approve Order** (for `Draft`/`Pending`), status change (`Processing`, `Completed`, `Cancelled`), and **Record Payment** (link to `#payment-modal` or `/payments` with preselected order).
   - KPI strip: `Subtotal`, `Tax`, `Total`, `Paid Amount`, `Outstanding Amount`.
   - `<section id="order-tabs" data-ashlar-tabs data-ashlar-tabs-default="items">`:
     - **Line Items:** all line items with historical `unit_price`, quantity, discount, and `line_total`.
     - **Payments:** all linked payments from the `payments` store.
     - **Activity:** logs for this order.
4. **Coordination (`coordinators/orders-coordinator.js`, documented per §9.5):**
   - **Why it is needed:** Saving/updating an order atomically updates two stores (`orders` + `order_items`) and then recalculates the balances of the linked `customer`.
   - **Business rules (§7) and validations:**
     1. The order must have a customer.
     2. The order must have at least 1 line item before approval (`Approved` / `Processing` / `Completed`), and every line item must have `quantity > 0`.
     3. **Suspended customer rule:** Disallow creating a new approved order or approving/changing status to `Approved`/`Processing`/`Completed` for a customer with status `Suspended` (cancel and show a clear message from the HTML dictionary).
     4. **Inactive product:** Disallow adding a new line item with an `Inactive` or `Discontinued` product.
     5. **Historical prices (Scenario C):** When editing an order, existing `order_items` retain their saved `unit_price`; the current `product.sale_price` is only applied when adding a new line item or explicitly selecting a new product.
     6. Amount calculations (**Scenario B**): `subtotal = sum(line_total)`, `tax = round2(subtotal * 0.18)`, `total = round2(subtotal + tax)`, `outstanding_amount = round2(total - paid_amount)`. Update the customer (`orders_count`, `total_ordered`, `total_paid`, `open_receivables`) and refresh Dashboard/Reports.
5. **Tests (`tests/meridian-orders.test.js` + headless Chrome):**
   - Opening `ord-001` (the order with 12 line items), adding/editing/deleting a line item (verifying Scenario B: `Subtotal`, `Tax`, `Total`, `Outstanding`, `Customer balance`), attempting to approve for a `Suspended` customer (`cus-003` — blocked!), attempting with an inactive product (blocked), and changing a product's price without altering the old `order_items.unit_price` (Scenario C).
