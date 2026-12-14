# Фаза 6 — Payments модул

> **Опсег на сесијата:** **Payments** (`/payments`, `/payments/:id`, `#payment-modal`).

---

## 1. Задолжителна MCP консултација пред работа

Преку `ln-ashlar` MCP (`version: "next"`):
- `get_component` и `get_markup`: `table`, `table-coordinator`, `options`, `form`, `validate`, `autosave`, `modal`, `confirm`, `tabs`, `date`, `number`, `status-badge`, `empty-state`.

---

## 2. Податочни полиња (§4.5)

- **Полиња:** `id`, `payment_number` (required, unique), `customer_id` (required → `customers`), `order_id` (required → `orders`), `payment_date`, `amount` (`> 0`), `method` (`Bank Transfer | Cash | Card`), `status` (`Pending | Completed | Failed | Refunded`), `reference_number`, `notes`.

---

## 3. Сметководствена логика и деловни правила (§7)

Мора строго и доследно да важат следните правила во UI, координаторот и релационите ролупи:

1. **Валиден износ:** `amount > 0` е задолжително.
2. **Конзистентност клиент ↔ нарачка:** Избирањето на `order_id` го врзува и усогласува `customer_id === order.customer_id`.
3. **Кои плаќања се сметаат за наплатени средства (`paid_amount`):**
   - `Completed`: влегува целосно во `order.paid_amount`.
   - `Pending` и `Failed`: придонесуваат `0` кон `order.paid_amount` и кон `Collected Funds`!
   - `Refunded`: придонесува `0` кон нето `order.paid_amount` (ако претходно `Completed` плаќање се означи како `Refunded`, нето `paid_amount` на нарачката се намалува за тој износ, со што `outstanding_amount = total - paid_amount` се враќа назад и клиентот повторно има отворено побарување; истовремено `refunded_amount` на нарачката го евидентира вратениот износ за увид). Забрането `Cancelled` нарачка да прима нови `Completed` плаќања.
4. **Забрана за прекумерно плаќање (Overpayment Guard):**
   - Кога плаќањето е `Completed` (или се креира со статус `Completed` / `Pending`), неговиот износ не смее да го надмине преостанатиот долг (`available_to_pay = order.total - other_completed_payments_sum`).
   - При измена на постојно плаќање (`id`), при проверка на максимумот се исклучува претходната `Completed` вредност на истото плаќање за да не се блокира легитимна измена на датум/белешка или делумна корекција на износ.
5. **Реактивност при креирање, измена, refund или бришење (Сценарио D):**
   - Секоја мутација на `payments` веднаш ги пресметува `order.paid_amount`, `order.outstanding_amount`, `order.refunded_amount` и `customer.total_paid`, `customer.open_receivables`.

---

## 4. Имплементација

1. **`partials/payments/index.html` (`/payments`):**
   - Табела со плаќања (`payment_number`, клиент, нарачка, датум, износ, метод, статус, референца), hash-адресибилен search, филтри по `status` (`Pending`, `Completed`, `Failed`, `Refunded`) и `method` (`Bank Transfer`, `Cash`, `Card`), сортирање по датум и износ.
   - `#payment-modal` (`<dialog class="ashlar-modal" data-ashlar-modal id="payment-modal">` со `autosave="meridian-payment-form"` и `validate`): избор на нарачка (опционално пред-филтрирано со преостанат долг), износ, метод, статус, датум, референца.
   - Two-Element `data-ashlar-confirm` за бришење плаќање (со автоматско освежување на салдото на нарачката и клиентот!).
2. **`partials/payments/detail.html` (`/payments/:id`):**
   - Целосен преглед на трансакцијата, директни линкови кон клиентот (`/customers/{{customer_id}}`) и нарачката (`/orders/{{order_id}}` со приказ на моменталниот `total`, `paid_amount`, `outstanding_amount`), брзи акции за промена на статус (`Mark Completed`, `Mark Refunded`) и историја на плаќања за истата нарачка.
3. **`coordinators/payments-coordinator.js` (§9.5 документиран):**
   - Ја спроведува проверката за `amount > 0`, усогласување `customer_id`, проверка за прекумерно плаќање (`ashlar-validate:set-custom` + тост од речник), и по `created|updated|deleted` ги освежува `orders`, `customers` и активните detail/list прикази.
4. **Тестови (`tests/meridian-payments.test.js` + headless Chrome):**
   - Делумно и целосно плаќање, блокирање прекумерно плаќање (`amount > outstanding`), проверка дека `Pending` и `Failed` не го намалуваат `outstanding_amount`, транзиција во `Refunded` и бришење плаќање (Сценарио D).
