# Фаза 5 — Orders & Order Items модул

> **Опсег на сесијата:** **Orders** и **Order Items** (`/orders`, `/orders/new`, `/orders/:id`, `/orders/:id/edit`).

---

## 1. Задолжителна MCP консултација пред работа

Преку `ln-ashlar` MCP (`version: "next"`):
- `get_component` и `get_markup`: `repeater`, `options`, `form`, `validate`, `autosave`, `table`, `table-coordinator`, `tabs`, `modal`, `confirm`, `date`, `number`, `stat`, `empty-state`.

---

## 2. Податочни полиња (§4.4)

- **Orders (`orders`):** `id`, `order_number` (required, unique), `customer_id` (required → `customers`), `created_at`, `expected_delivery_at`, `status` (`Draft | Pending | Approved | Processing | Completed | Cancelled`), `items_count`, `subtotal`, `tax`, `total`, `paid_amount`, `outstanding_amount`, `notes`.
- **Order Items (`order_items`):** `id`, `order_id` → `orders`, `product_id` → `products`, `quantity` (`> 0`), `unit_price` (историски снимена продажна цена при креирање/додавање ставка), `discount_pct` (`0–100`), `line_total` (`quantity * unit_price * (1 - discount_pct / 100)`).

---

## 3. Имплементација

1. **`partials/orders/index.html` (`/orders`):**
   - Листа на нарачки (`table` + `table-coordinator` поврзана со `orders` store), search по број на нарачка и клиент, филтри по `status` (`Draft`, `Pending`, `Approved`, `Processing`, `Completed`, `Cancelled`) и клиент/статус на наплата (`Unpaid`, `Partial`, `Paid`) со hash зачувување, сортирање по датум, `total`, `outstanding_amount`.
   - Примарна акција `<a href="/orders/new" class="btn">New Order</a>`.
2. **`partials/orders/form.html` (`/orders/new` и `/orders/:id/edit`):**
   - Единствена форма со `data-ashlar-validate` и `data-ashlar-autosave="meridian-order-form"`.
   - Избор на клиент (`<select name="customer_id" data-ashlar-options="customers">`), датум на испорака, статус и белешки.
   - Динамички ставки со официјалниот Ashlar **`repeater`** (`data-ashlar-repeater="order_items"`, `min="1"`): секој ред има производ (`<select>` само со `Active` производи при додавање нова ставка; веќе зачуваните ставки го чуваат и прикажуваат постоечкиот производ дури и ако подоцна станал `Inactive`), количина (`> 0`), `unit_price` (автоматски пополнета од `product.sale_price` при избор на производ за **нова** ставка), попуст `%` (`0–100`), и line total.
   - Жив преглед на `Subtotal`, `Tax` (на пр. 18% на `subtotal`), `Total`, `Paid Amount`, `Outstanding Amount`.
3. **`partials/orders/detail.html` (`/orders/:id`):**
   - `.page-header` со број на нарачка, статус, акции: **Edit Order** (`/orders/{{id}}/edit`), брза акција **Approve Order** (за `Draft`/`Pending`), промена на статус (`Processing`, `Completed`, `Cancelled`) и **Record Payment** (линк кон `#payment-modal` или `/payments` со преселектирана нарачка).
   - KPI лента: `Subtotal`, `Tax`, `Total`, `Paid Amount`, `Outstanding Amount`.
   - `<section id="order-tabs" data-ashlar-tabs data-ashlar-tabs-default="items">`:
     - **Line Items:** сите ставки со историска `unit_price`, количина, попуст и `line_total`.
     - **Payments:** сите поврзани плаќања од `payments` store.
     - **Activity:** логови за оваа нарачка.
4. **Координација (`coordinators/orders-coordinator.js`, документирано по §9.5):**
   - **Зошто е потребен:** Снимањето/измената на нарачка атомично ажурира два stores (`orders` + `order_items`) и потоа ги ре-пресметува салдата на поврзаниот `customer`.
   - **Деловни правила (§7) и проверки:**
     1. Нарачката мора да има клиент.
     2. Нарачката мора да има најмалку 1 ставка пред одобрување (`Approved` / `Processing` / `Completed`), и секоја ставка мора да има `quantity > 0`.
     3. **Suspended клиент правило:** Забрането креирање на нова одобрена нарачка или одобрување/менување статус во `Approved`/`Processing`/`Completed` за клиент со статус `Suspended` (откажи и прикажи јасна порака од HTML речникот).
     4. **Неактивен производ:** Забрането додавање нова ставка со `Inactive` или `Discontinued` производ.
     5. **Историски цени (Сценарио C):** При едитирање нарачка, постоечките `order_items` ја задржуваат својата зачувана `unit_price`; новата `product.sale_price` се зема само при додавање нова ставка или експлицитен избор на нов производ.
     6. Пресметка на износи (**Сценарио B**): `subtotal = sum(line_total)`, `tax = round2(subtotal * 0.18)`, `total = round2(subtotal + tax)`, `outstanding_amount = round2(total - paid_amount)`. Ажурирај го клиентот (`orders_count`, `total_ordered`, `total_paid`, `open_receivables`) и освежи Dashboard/Reports.
5. **Тестови (`tests/meridian-orders.test.js` + headless Chrome):**
   - Отворање на `ord-001` (нарачката со 12 ставки), додавање/менување/бришење ставка (проверка на Сценарио B: `Subtotal`, `Tax`, `Total`, `Outstanding`, `Customer balance`), обид за одобрување за `Suspended` клиент (`cus-003` — блокирано!), обид со неактивен производ (блокирано), и промена на цена на производ без промена на старата `order_items.unit_price` (Сценарио C).
