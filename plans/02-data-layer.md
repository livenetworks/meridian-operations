# Фаза 2 — Data Layer (Stores, Seed Data, Coordinators, IndexedDB, Demo Reset)

> **Опсег на сесијата:** Само податочниот слој, почетните 990 релациони записи, IndexedDB перзистенцијата, деловната синхронизација и глобалниот Demo Reset. **НЕ имплементирај** UI табели/форми за Customers, Products, Orders, Payments, Employees, Projects, Dashboard или Reports во оваа фаза.

---

## 1. Задолжителна MCP консултација пред работа

Пред да менуваш код, прочитај преку `ln-ashlar` MCP (`version: "next"`):
- `get_component` и `get_markup`: `data-store`, `data-coordinator`, `modal`, `toast`
- `get_doctrine`: `data-layer`, `data-flow`, `write-workflow`, `reactive-architecture`, `coordinator-authoring`

---

## 2. Фајлови за креирање / измена

1. **[index.html](../index.html)** — Надвор од `#app-outlet` (трајно монтирани за целиот животен век на SPA):
   - 10 `<div data-ashlar-data-coordinator="<entity>" id="<entity>-coordinator">` контейнери со вгнезден `<div data-ashlar-data-store id="<entity>" data-ashlar-data-store-db="meridian-operations-v1" data-ashlar-data-store-name="<entity>" data-ashlar-data-store-stale="never"></div>` за:
     `customers`, `product_categories`, `products`, `orders`, `order_items`, `payments`, `employees`, `projects`, `tasks`, `activity_logs`.
   - Инертен шаблон за почетните податоци: `<template id="meridian-seed-data" data-ashlar-include="data/seed-data.html"></template>` (надвор од секој `data-store`!).
   - Вклучување на `<script src="coordinators/data-engine.js" defer></script>` веднаш по `shell-coordinator.js`.
2. **[data/seed-data.html](../data/seed-data.html)** (и по желба скрипта `scripts/generate-seed.mjs` за детерминистичко генерирање и математичка проверка):
   - Содржи 10 `<script type="application/json" data-meridian-seed="<entity>">` блокови со вкупно **990 поврзани записи**:
     - `customers`: **32** (`cus-001`..`cus-032`)
     - `product_categories`: **8** (`cat-001`..`cat-008`)
     - `products`: **85** (`prd-001`..`prd-085`)
     - `orders`: **120** (`ord-001`..`ord-120`)
     - `order_items`: **420** (`itm-001`..`itm-420`)
     - `payments`: **90** (`pay-001`..`pay-090`)
     - `employees`: **12** (`emp-001`..`emp-012`)
     - `projects`: **8** (`prj-001`..`prj-008`)
     - `tasks`: **65** (`tsk-001`..`tsk-065`)
     - `activity_logs`: **150** (`act-001`..`act-150`)
   - **Задолжителни специфични сценарија од §6 во seed податоците:**
     - **Customers:** клиент со точно 14 нарачки (`cus-001`); клиент со повеќе ненаплатени нарачки (`cus-002`); клиент со статус `Suspended` (`cus-003`); клиент со висок кредитен лимит (`cus-004`); клиент со 0 нарачки (`cus-032`).
     - **Orders:** нарачка со точно 12 ставки (`ord-001`); делумно платена нарачка; целосно платена нарачка; неплатена нарачка; `Pending`, `Completed` и `Cancelled` нарачки.
     - **Products:** производи со ниска залиха (`0 < stock_qty <= min_stock_qty`), производи без залиха (`stock_qty === 0`), производ со висока продажна цена, `Inactive` и `Discontinued` производи.
     - **Projects:** активен проект со точно **75% прогрес** (пр. 6 од 8 задачи `Completed`, `prj-001`); проект со поминат рок (`due_date` во минатото со недовршени задачи); `Completed` проект (100% завршени задачи); `On Hold` проект.
     - **Employees:** вработен со повеќе активни задачи; вработен без доделени задачи (`0`); вработен со мешавина од завршени и активни задачи.
   - Сите изведени полиња во seed (`subtotal`, `tax`, `total`, `paid_amount`, `outstanding_amount`, `orders_count`, `total_ordered`, `total_paid`, `open_receivables`, `stock_state`, `progress`, `active_tasks_count`) мора **математички 100% да се совпаѓаат** со ставките, плаќањата и задачите.
3. **[coordinators/data-engine.js](../coordinators/data-engine.js)** (IIFE, документирано според §9.5):
   - **Проблем:** Одржува првична IndexedDB хидратација без бришење на промените при reload, ги поврзува релационите `setPresenters` низ 10-те stores, ги пресметува ролупите (`subtotal`/`tax`/`total`/`paid`/`outstanding`, `customer` салда, `project.progress`, `employee` оптоварување, `product.stock_state`), применува заеднички деловни правила (§7), бележи `activity_logs` и извршува атомичен Demo Reset.
   - **Механика:**
     - Слуша `ashlar-data-store:initialized`: ако `!e.detail.hasCache`, го парсира соодветниот JSON блок од `document.getElementById('meridian-seed-data').content` и испраќа `ashlar-data-store:request-apply-sync` со `{ records, deletedIds: [], syncedAt }`.
     - Регистрира `setPresenters` на релационите координатори (пр. `products` добива `category_name`; `orders` добива `customer_name`, `customer_status`; `order_items` добива `order_number`, `product_name`, `product_sku`; `payments` добива `customer_name`, `order_number`; `employees` добива `manager_name`; `projects` добива `customer_name`, `manager_name`; `tasks` добива `project_name`, `assignee_name`; `activity_logs` добива `actor_name`).
     - Преку batch-реакција на `ashlar-data-store:created|updated|deleted` ги освежува зависните табели/листи (пр. промена на `customers` ги ре-евалуира `orders`, `payments`, `projects`) и ги ажурира rollups преку `ashlar-data-coordinator:request-update`.
     - Слуша `submit` на `#reset-demo-modal form`: повикува `window.Ashlar.ashlarDataStore.clearAll()`, повторно ги полни сите 10 stores со почетните 990 записи преку `request-apply-sync`, запишува активност/тост од HTML речникот (`buildDict`) и го затвора модалот (`ashlar-modal:request-close`).
     - Ја изложува само помошната read-only/domain CQS површина на `window.MeridianData` (без сопствен store, строго читање преку `dataStore.getAll` / `getById` и мутации строго преку `ashlar-data-coordinator:request-*`).
4. **[partials/shell/notifications.html](../partials/shell/notifications.html) & [partials/shell/header.html](../partials/shell/header.html):**
   - Додај HTML речник (`<ul id="meridian-data-dict" hidden><li data-meridian-dict="...">...</li></ul>`) за системските/reset/validation тост пораки (**Zero JS Display Text**).
   - Додај `<dialog class="ashlar-modal" data-ashlar-modal id="reset-demo-modal">` (со директен `<form method="dialog">` — високо-ризична операција, па мора модал, а не inline `confirm`!) и `<a href="#reset-demo-modal">` во header/System Status модалот; во `#system-info-modal` додај преглед на бројот на записи по store.
5. **`tests/meridian-data-layer.test.js`:**
   - Unit + `fake-indexeddb` тестови за сите 990 записи, референцијален интегритет (0 сирачиња), присуство на сите сценарија од §6, математичка конзистентност, перзистенција и целосен Demo Reset.

---

## 3. Верификација на Фаза 2 (пред стоп)

1. `node --test tests/meridian-shell.test.js tests/meridian-data-layer.test.js` — сите тестови мора да поминат.
2. `npm run sync:schemas:check` и `VALID_ATTRIBUTES` проверка на сите нови HTML атрибути.
3. **Headless Chrome проверка на `http://meridian-operations.test/`:**
   - Провери дека сите 10 stores иницијализираат и содржат вкупно 990 записи во IndexedDB (`32, 8, 85, 120, 420, 90, 12, 8, 65, 150`).
   - Измени запис преку официјален `ashlar-data-coordinator:request-update`, направи `page.reload()` и потврди дека измената е перзистирана во IndexedDB (не е прегазена од seed).
   - Отвори `#reset-demo-modal`, потврди Reset, направи `page.reload()` и потврди дека сите 10 stores се вратени на точните 990 почетни записи, со 0 `console.error` и 0 `pageerror`.
4. Прикажи македонски извештај и **застани**.
