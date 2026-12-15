# Meridian Operations — Главен план за имплементација (Фази 0–11)

Овој документ е централен индекс и архитектонски договор за изградба на **Meridian Operations** (`./`) врз `@livenetworks/ashlar` v3.0.0 (`Enterprise Edge`, `light` mode, `compact` density), подготвен за работа фаза по фаза во одделни сесии.

---

## 1. Тековен статус по фази

| Фаза | Назив | Статус | Детален план |
|---:|---|---|---|
| 0 | Анализа и архитектонски план | Завршена | Одобрено од корисникот |
| 1 | Application Shell (100% нативен Ashlar `ui-coordinator` + `Enterprise Edge` без custom JS/CSS закрпи) | Завршена и верификувана | [index.html](../index.html) |
| 2 | Data Layer (10 stores + 990 записи + IndexedDB + Demo Reset) | Завршена и верификувана | [02-data-layer.md](./02-data-layer.md) |
| 3 | Customers (листа, CRUD модал, детал, деловни правила) | Следна | [03-customers.md](./03-customers.md) |
| 4 | Products & Product Categories (каталог, SKU, залиха) | Планирана | [04-products.md](./04-products.md) |
| 5 | Orders & Order Items (`repeater`, пресметки, историски цени) | Планирана | [05-orders.md](./05-orders.md) |
| 6 | Payments (поврзување, прекумерно плаќање, `Refunded`) | Планирана | [06-payments.md](./06-payments.md) |
| 7 | Employees (директориум, менаџер, детал, оптоварување) | Планирана | [07-employees.md](./07-employees.md) |
| 8 | Projects & Tasks (задачи, прогрес од задачи, рокови) | Планирана | [08-projects-and-tasks.md](./08-projects-and-tasks.md) |
| 9 | Dashboard (9 реални KPI + 5 визуелизации) | Планирана | [09-dashboard.md](./09-dashboard.md) |
| 10 | Reports (8 извештаи врз истите IndexedDB податоци) | Планирана | [10-reports.md](./10-reports.md) |
| 11 | Финална проверка (Сценарија A–F) + чистење на старите демоа | Планирана | [11-final-verification-and-cleanup.md](./11-final-verification-and-cleanup.md) |

> **Забелешка за старите демоа:** `demo/admin/` и `demo/landing/` (Presentation) **мора да останат недопрени и функционални**. `demo/reactive-showcase/` и `demo/spa/` (+ `demo/docuflow/` доколку постои) се отстрануваат **дури во Фаза 11** по целосна верификација на Meridian Operations.

---

## 2. Како да започнеш нова сесија за следната фаза

Копирај го следниот prompt на почеток на нова сесија (заменувајќи го бројот/фајлот на фазата):

```text
Прочитај ги plans/00-MASTER-PLAN.md и plans/02-data-layer.md и имплементирај ја ИСКЛУЧИВО таа фаза според правилата. По завршување, верификувај, прикажи структуриран извештај на македонски и застани.
```

---

## 3. Задолжителни правила за секоја сесија (§2, §9, §10, §14)

1. **Строго модул по модул / фаза по фаза:**
   - Никогаш не имплементирај повеќе фази одеднаш.
   - По завршување на фазата, секогаш прикажи на македонски: што е имплементирано, кои Ashlar компоненти се користени, кои MCP документации биле консултирани, кои тестови и headless Chrome проверки се извршени, и кои проблеми останале — па **застани и чекај експлицитна потврда**.
2. **Задолжителна консултација на `ln-ashlar` MCP пред секој UI модул:**
   - Пред пишување HTML/JS, повикај `get_component`, `get_markup`, `get_attribute`, `get_events` и `get_doctrine` (`version: "next"`) на `ln-ashlar` MCP.
   - Никогаш не измислувај непостоечки компоненти, `data-ashlar-*` атрибути, настани или методи. Секој `data-ashlar-*` атрибут мора да постои во `components/debug/src/generated-attributes.js` (`VALID_ATTRIBUTES`).
3. **DOM-first филозофија и минимум custom JavaScript:**
   - Не создавај сопствен router, store, template renderer или `createElement` UI градител — HTML структурите стојат во `<template data-ashlar-template="...">` + `fill()` / `table` / `list`.
   - Секој custom coordinator е мал event-driven IIFE модул, без приватно UI рендерирање, без директни повици на mutation методи (`el.ashlar*.update()` и сл.), почитува CQS (`ashlar-data-coordinator:request-*` и `setAttribute` за мутации; читање дозволено), и мора да ги има документирани 5-те точки од §9.5 во header коментарот.
   - **Zero Display Text in JS:** Забранет е хардкодиран UI текст (тостови, статусни етикети, грешки) во JS. Сите преводливи текстови стојат во HTML преку `<ul hidden><li data-ashlar-*-dict="key">...</li></ul>` (`buildDict`) или користат `Intl`.
4. **URL Hash и UX насекаде каде што е можно:**
   - `#modal-id` / `#modal-id:<id>` за модали, `#tabs-id:<panel>` за табови, `data-ashlar-hash` за search/filter/sort во табели, `data-ashlar-autosave` за форми.
   - Јавните e-mail и телефонски контакти во прикази/шаблони се заштитуваат со `data-ashlar-obfuscator`.
   - Single-item ниско-ризични акции користат `data-ashlar-confirm` (Two-Element Mode: `data-ashlar-confirm-idle` / `data-ashlar-confirm-active`), а високо-ризични или масовни акции (на пр. Demo Reset) користат `modal`.
5. **Дизајн систем и SCSS (`Enterprise Edge`):**
   - Light theme, compact density, **нула raw hex бои** (`#fff`, `#000` и сл. се забранети), исклучиво Ashlar дизајн токени и миксини (`@use '../../../theme/config/mixins' as *;`).
   - Генерички класи (`.section-card`, `.meta-grid`, `.badge`) за стил, `#id` за уникатни layout правила; без измислени feature-префиксирани класи и без менување на глобалните Ashlar фајлови само за потребите на демото.

---

## 4. Клучни технички факти за Ashlar (проверени во изворниот код)

Овие 6 факти се проверени директно во изворниот код на Ashlar и мора да се почитуваат во сите фази:

1. **Нативна `api-connector` хидратација со перзистенција преку reload:**
   - Инлајн `<script type="application/json">` внатре во `[data-ashlar-data-store]` при секој reload извршува `_commit(..., { reset: true })` (за SSR страници).
   - **Решение:** Почетните 990 записи стојат во 10 одделни статички JSON фајлови (`data/<entity>.json`). Секој `data-coordinator` вгнездува `data-store` (`data-ashlar-data-store-stale="never"`) и `data-ashlar-api-connector` (`data-ashlar-api-base-url="data"`, `data-ashlar-api-path="/<entity>.json"`). На прв boot (`hasCache === false`) и при Demo Reset (`clearAll()` + `request-force-sync`), нативниот `data-coordinator` + `api-connector` ги повлекува JSON фајловите и ги запишува во IndexedDB, а при `reload` (`hasCache === true` + `stale="never"`) не прави мрежно преземање и ги чува локалните измени!
2. **Редослед на `getAll()` vs `setPresenters` (`components/data-store/src/data-store-model.js`):**
   - `filter` → `search` → `sort` се извршуваат врз зачуваните IndexedDB записи **пред** `setPresenters`.
   - Затоа, изведените бројки/статуси потребни за сортирање и филтрирање (`subtotal`, `tax`, `total`, `paid_amount`, `outstanding_amount`, `orders_count`, `total_ordered`, `total_paid`, `open_receivables`, `stock_state`, `progress`, `active_tasks_count`) се ажурираат на записите во IndexedDB преку `ashlar-data-coordinator:request-update`, додека релационите ознаки (`customer_name`, `category_name`, `product_name`, `manager_name`, `assignee_name`, `order_number`) се решаваат динамички во `setPresenters` за секое преименување веднаш да се рефлектира секаде (Сценарија A и C).
3. **Структура на модален панел (`theme/components/_modal.scss` линија 7):**
   - `@include modal-panel` се однесува исклучиво на `.ashlar-modal > form`. Секој `<dialog class="ashlar-modal" data-ashlar-modal>` **мора** да содржи директен `<form>` потомок (`method="dialog"` за информативни/потврдни модали).
4. **Hash deep-link полнење на форма при Edit (`docs/architecture/hash-state.md` Правило 4):**
   - `ui-coordinator` го отвора `#modal-id:<id>` и при boot и при SPA навигација, но полнењето на полињата го прави координатор што слуша `ashlar-modal:open`, го чита `hashGet(modal.id)`, го зема записот од соодветниот `data-store`, го поставува `data-ashlar-modal-mode="edit"` и повикува `window.Ashlar.ashlarFill`.
5. **Модуларни еднонаменски Ashlar координатори (Layer 2):**
   - Наместо еден монолитен податочен скриптен фајл, податочниот слој е поделен на 7 мали `registerComponent` координатори скопирани строго на нивното `this.dom` поддрво (без `document.*` повици и без `window.*` глобали): `local-persistence.js` (egress мапери и адаптер за локални CRUD записи кон статички `.json` конектори со нативен `_temp_*` -> `cus-033` id-swap), `relations-coordinator.js` (`setPresenters`), `catalog-rollups.js`, `ledger-rollups.js`, `delivery-rollups.js`, `activity-logger.js` и `demo-reset.js`. Модулските CRUD координатори во Фази 3–8 слушаат на `ashlar-data-store:created|updated|deleted` за затворање модал, чистење `autosave` и тост порака од HTML речник.
6. **View Transitions во `router.js`:**
   - При headless Chrome тестирање на `http://meridian-operations.test/`, после клик на SPA рута почекај `document.getAnimations({ subtree: true }).length === 0` (`~250ms` view-transition) пред кликнување на header overlays.

---

## 5. Единствен модел на податоци (10 ентитети, 990 записи)

База: `data-ashlar-data-store-db="meridian-operations-v1"`. Сите примарни клучеви се стринг ID-ја за 100% конзистентност со URL рутите (`/customers/cus-001`, `/orders/ord-001` итн.).

| # | Store / Scope | ID формат | Бр. записи | Надворешни клучеви | Перзистирани изведени полиња (Rollups) | Динамички `setPresenters` полиња |
|---|---|---|---:|---|---|---|
| 1 | `customers` | `cus-001..032` | 32 | — | `orders_count`, `total_ordered`, `total_paid`, `open_receivables` | — |
| 2 | `product_categories` | `cat-001..008` | 8 | — | `products_count` | — |
| 3 | `products` | `prd-001..085` | 85 | `category_id` → `product_categories` | `stock_state` (`in_stock \| low_stock \| out_of_stock`) | `category_name`, `category_code` |
| 4 | `orders` | `ord-001..120` | 120 | `customer_id` → `customers` | `items_count`, `subtotal`, `tax`, `total`, `paid_amount`, `outstanding_amount`, `refunded_amount` | `customer_name`, `customer_status` |
| 5 | `order_items` | `itm-001..420` | 420 | `order_id` → `orders`, `product_id` → `products` | `unit_price` (историски!), `line_total` | `order_number`, `product_name`, `product_sku` |
| 6 | `payments` | `pay-001..090` | 90 | `customer_id` → `customers`, `order_id` → `orders` | — | `customer_name`, `order_number` |
| 7 | `employees` | `emp-001..012` | 12 | `manager_id` → `employees` (nullable) | `active_tasks_count`, `completed_tasks_count`, `projects_count`, `workload_level` | `manager_name` |
| 8 | `projects` | `prj-001..008` | 8 | `customer_id` → `customers`, `manager_id` → `employees` | `tasks_count`, `completed_tasks_count`, `overdue_tasks_count`, `progress` | `customer_name`, `manager_name` |
| 9 | `tasks` | `tsk-001..065` | 65 | `project_id` → `projects`, `assignee_id` → `employees` (nullable) | `is_overdue` (се освежува и на тековен датум) | `project_name`, `assignee_name` |
| 10 | `activity_logs` | `act-001..150` | 150 | `entity_type`, `entity_id`, `actor_employee_id` | — | `actor_name` |

---

## 6. Матрица на реактивност низ модулите (Сценарија A–F)

| Сценарио | Акција на корисник | Што мора автоматски да се ажурира (без reload) |
|---|---|---|
| **A — Customer** | Промена на име/статус на клиент | Customers листа, Customer detail, Orders (листа + детал), Payments, Projects, Dashboard (Top Customers), Reports |
| **B — Order** | Додавање/измена/бришење ставка или количина | `order.subtotal`, `order.tax`, `order.total`, `order.paid_amount`, `order.outstanding_amount`, `customer.*`, Dashboard, Reports |
| **C — Product** | Промена на име или `sale_price` на производ | Каталогот на производи, Product detail, новите Order Items ја преземаат новата цена; **постоечките Order Items ја задржуваат историската `unit_price`** (а `product_name` се ажурира преку presenter) |
| **D — Payment** | Креирање, измена, `Refunded`, или бришење плаќање | `order.paid_amount`, `order.outstanding_amount`, `customer.total_paid`, `customer.open_receivables`, Dashboard, Reports |
| **E — Tasks** | Промена на статус / носител / рок на задача | `project.progress`, `project.completed_tasks_count`, `project.tasks_count`, `employee.active_tasks_count`, `employee.workload_level`, Dashboard, Reports |
| **F — Cross-route** | Промена на податок на една рута, премин на друга рута | Сите views ги читаат истите перзистентни IndexedDB stores и добиваат свежи податоци/presenters без page reload |
