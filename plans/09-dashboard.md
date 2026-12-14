# Фаза 9 — Dashboard

> **Опсег на сесијата:** Целосен **Dashboard** (`/`) базиран **исклучиво** на реалните податоци од 10-те IndexedDB stores. Никакви хардкодирани KPI бројки или посебен dataset!

---

## 1. Задолжителна MCP консултација пред работа

Преку `ln-ashlar` MCP (`version: "next"`):
- `get_component` и `get_markup`: `stat`, `stat-card`, `chart`, `list`, `table`, `progress`, `circular-progress`, `number`, `date`, `time`, `empty-state`.

---

## 2. Задолжителни KPI вредности и пресметки (§4.1)

Сите 9 KPI метрики мора да се пресметаат во реално време од stores и веднаш да реагираат на промени во другите модули (Сценарија A–F):

1. **Вкупен број клиенти (`Total Customers`):** `customers.length` (со поднаслов колку `Active` / `Suspended`).
2. **Вкупен број нарачки (`Total Orders`):** `orders.length` (со приказ колку не-откажани активни нарачки).
3. **Вкупна вредност на нарачки (`Total Order Value`):** збир од `order.total` за сите нарачки со `status !== 'Cancelled'` (§7).
4. **Наплатени средства (`Collected Funds`):** збир од `payment.amount` за сите плаќања со `status === 'Completed'` (или еквивалентен нето `order.paid_amount` за активни нарачки; бројката мора да се совпаѓа со Reports!).
5. **Ненаплатени побарувања (`Unpaid Receivables`):** збир од `order.outstanding_amount` за сите нарачки со `status !== 'Cancelled' && order.outstanding_amount > 0`.
6. **Активни проекти (`Active Projects`):** број проекти со `status === 'Active'`.
7. **Завршени задачи (`Completed Tasks`):** број задачи со `status === 'Completed'`.
8. **Задачи со поминат рок (`Overdue Tasks`):** број задачи со `status !== 'Completed' && due_date < today`.
9. **Последни деловни активности (`Recent Activities`):** последните N записи од `activity_logs` сортирани по `created_at DESC` со кориснички контекст (`actor_name`) и директен линк до соодветниот објект (`/customers/:id`, `/orders/:id`, `/projects/:id` итн.).

---

## 3. Задолжителни 5 визуелизации (§4.1)

1. **Приходи по месеци (`Monthly Revenue`):** `data-ashlar-chart` (line/bar график) од месечен збир на `order.total` (`status !== 'Cancelled'`), споредено или паралелно со наплата (`Completed` payments).
2. **Статус на нарачки (`Orders by Status`):** `data-ashlar-chart` / распределба по `Draft`, `Pending`, `Approved`, `Processing`, `Completed`, `Cancelled`.
3. **Статус на проекти (`Projects by Status`):** `data-ashlar-chart` / прогрес по `Planning`, `Active`, `On Hold`, `Completed`, `Cancelled`.
4. **Најзначајни клиенти (`Top Customers`):** рангирана табела/листа (Top 5–8 клиенти по нето вредност на не-откажани нарачки + отворени побарувања + линк `/customers/:id`).
5. **Производи со ниска залиха (`Low-Stock & Out-of-Stock Products`):** листа/табела на производи каде `stock_qty <= min_stock_qty` (со ознака за `stock_qty === 0` без залиха и `stock_qty > 0` ниска залиха + линк `/products/:id`).

---

## 4. Имплементација и тестови

1. **`partials/dashboard/index.html`:** Семантички `<section>` картички, Ashlar `.stat-card` мрежа, `[data-ashlar-chart]` контејнери со соодветни `<template data-ashlar-template="...">` листи/табели и `<ul hidden>` речник.
2. **`coordinators/dashboard-coordinator.js` (§9.5 документиран):**
   - Чита од 10-те stores (CQS), ги пресметува агрегатите (споделена чиста агрегациска логика во мал helper без дуплирање со Reports), и ги турка преку Ashlar `ashlar-stat:request-*` / `ashlar-chart:set-data` / `fill()` кога `#app-outlet` ќе монтира Dashboard или кога некој store ќе емитува промена.
3. **`tests/meridian-dashboard.test.js` + headless Chrome:**
   - Потврди дека секој KPI на `/` математички се совпаѓа со суровите IndexedDB записи (клиенти = 32, нарачки, вкупна вредност без `Cancelled`, наплатено, побарувања, активни проекти, завршени/задоцнети задачи).
   - Направи измена на нарачка, плаќање, производ или задача на друга рута, врати се на `/`, и потврди дека Dashboard KPI бројките и Top Customers / Low Stock листите веднаш се освежиле без reload (Сценарија A–F).
