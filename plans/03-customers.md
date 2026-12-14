# Фаза 3 — Customers модул (Листа, CRUD, Детал, Деловни правила)

> **Опсег на сесијата:** Само **Customers** (`/customers`, `/customers/:id`, `#customer-modal`). Предпоставка: Фаза 2 (Data Layer) е завршена и верификувана.

---

## 1. Задолжителна MCP консултација пред работа

Преку `ln-ashlar` MCP (`version: "next"`):
- `get_component` и `get_markup`: `table`, `table-coordinator`, `search`, `filter`, `sort`, `form`, `validate`, `autosave`, `modal`, `confirm`, `tabs`, `fill`, `number`, `date`, `obfuscator`, `empty-state`, `modal-crud`.

---

## 2. Податочни полиња (§4.2)

- **Полиња:** `company_name` (required), `contact_person` (required), `email` (required, email validation; `data-ashlar-obfuscator` во прикази), `phone` (`data-ashlar-obfuscator` во прикази), `address`, `city`, `country`, `tax_id`, `status` (`Active | Inactive | Suspended`), `credit_limit` (`>= 0`), `registered_at`, `notes`.
- **Пресметани полиња за приказ/табела/сортирање:** `orders_count`, `total_ordered`, `total_paid`, `open_receivables` (пресметани од нарачки и плаќања на клиентот, каде `Cancelled` нарачки не влегуваат во `total_ordered` / побарувања).

---

## 3. Имплементација (HTML-first + минимална координација)

1. **`partials/customers/index.html`:**
   - `.page-header` со наслов, краток опис и `<a href="#customer-modal" class="btn">New Customer</a>`.
   - Toolbar со `data-ashlar-search` (`data-ashlar-hash` за зачувување на пребарувањето), `data-ashlar-filter` по `status` (`Active`, `Inactive`, `Suspended`) и `country` (во popover со `data-ashlar-hash`), и бројачи (`[data-ashlar-table-filtered]`, `[data-ashlar-table-total]`).
   - `table[data-ashlar-table]` поврзана со `data-ashlar-table-coordinator` кон `customers` store, со сортирање по компанија, статус, кредитен лимит, број на нарачки, вредност и отворени побарувања (`data-ashlar-hash`), пагинација/виртуелизација доколку ја поддржува конфигурацијата, `<template data-ashlar-template="...">` ред со обфускиран `mailto:`/`tel:`, линк до `/customers/{{id}}`, `#customer-modal:{{id}}` Edit линк, и Two-Element `data-ashlar-confirm` за Delete.
   - Empty state за празен резултат/филтер и `#customer-modal` (`<dialog class="ashlar-modal" data-ashlar-modal id="customer-modal">` со директен `<form data-ashlar-form="customer-form" data-ashlar-data-coordinator-scope="customers" data-ashlar-validate data-ashlar-autosave="meridian-customer-form">`).
2. **`partials/customers/detail.html` (`/customers/:id`):**
   - Hash-адресибилен `<section id="customer-tabs" data-ashlar-tabs data-ashlar-tabs-default="overview">`:
     - **Overview:** сите 12 основни полиња (`<time data-ashlar-date>`, `<span data-ashlar-number>`, обфускиран е-маил и телефон), KPI картички (`Total Orders Value`, `Total Paid`, `Open Receivables`, `Credit Limit`), и акција `<a href="#customer-modal:{{id}}" class="btn">Edit Customer</a>`.
     - **Orders:** табела/листа со сите нарачки на клиентот и директни линкови до `/orders/:id`.
     - **Payments:** историја на плаќања за овој клиент.
     - **Projects:** поврзани проекти на клиентот.
     - **Activity:** последни активности поврзани со клиентот.
3. **Координација за деловни правила (`coordinators/customers-coordinator.js` или модул во `coordinators/`, документирано по §9.5):**
   - **Правило за бришење (§7):** Пред бришење (`ashlar-data-store:before-delete` или `confirm` акција на клиент), провери дали клиентот има поврзани нарачки или проекти (`orders` / `projects` во IndexedDB). Ако има, откажи го бришењето (`e.preventDefault()`) и прикажи јасна тост порака од HTML речникот (клиент без нарачки, на пр. `cus-032`, смее да се избрише).
   - **Edit пополнување и зачувување:** Слуша `ashlar-modal:open` за `#customer-modal` (ако `hashGet('customer-modal')` има `id`, полни ја формата со `ashlarFill` и постави `data-ashlar-modal-mode="edit"`), а по `ashlar-data-store:created|updated` за `customers` го затвора модалот, го освежува detail приказот (доколку е активен `/customers/:id`) и **ги освежува поврзаните presenters** (**Сценарио A**).
4. **Тестови (`tests/meridian-customers.test.js` + headless Chrome):**
   - Провери креирање нов клиент, `autosave` зачувување, измена преку `#customer-modal:<id>`, проверка на Сценарио A (преименување на клиент веднаш видливо во листата, деталот и на рутата `/orders` / `/payments`), блокирано бришење на клиент со нарачки (`cus-001`) наспроти дозволено бришење на клиент без нарачки (`cus-032`), reload перзистенција и 0 грешки во конзола.
