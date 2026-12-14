# Фаза 10 — Reports модул

> **Опсег на сесијата:** Сите 8 **Reports** (`/reports`, `#reports-tabs`) пресметани директно врз истите IndexedDB stores како Dashboard и останатите модули.

---

## 1. Задолжителна MCP консултација пред работа

Преку `ln-ashlar` MCP (`version: "next"`):
- `get_component` и `get_markup`: `tabs`, `chart`, `table`, `filter`, `sort`, `stat`, `number`, `date`, `progress`, `empty-state`.

---

## 2. Задолжителни 8 извештаи (§4.8)

Секој извештај живее во hash-адресибилен таб внатре во `<section id="reports-tabs" data-ashlar-tabs data-ashlar-tabs-default="monthly-sales">`, со прегледна табела + сумарни KPI картички + каде што има смисла визуелизација (`data-ashlar-chart`) и филтер по период/статус:

1. **Продажба по месеци (`#reports-tabs:monthly-sales`):** месеци (`YYYY-MM`), број нарачки, `Subtotal`, `Tax`, `Total Sales`, `Collected`, `Outstanding` (**строго без `Cancelled` нарачки** според §7!).
2. **Продажба по клиенти (`#reports-tabs:customer-sales`):** клиент (линк до `/customers/:id`), статус, број активни нарачки, `Total Sales`, `Paid`, `Open Receivables`, `% од вкупна продажба`.
3. **Продажба по производи (`#reports-tabs:product-sales`):** производ (`/products/:id`), SKU, категорија, продадени парчиња (`sum(quantity)` од `order_items` чија нарачка не е `Cancelled`), **приход пресметан од историската `order_items.line_total`**, просечна продажна цена и моментална залиха.
4. **Ненаплатени побарувања (`#reports-tabs:receivables`):** отворени нарачки (`status !== 'Cancelled' && outstanding_amount > 0`) групирани/сортирани по висина на долг и доцнење, со клиент, `Total`, `Paid`, `Outstanding`.
5. **Статус на нарачки (`#reports-tabs:order-status`):** преглед по статус (`Draft`, `Pending`, `Approved`, `Processing`, `Completed`, `Cancelled`): број нарачки, удел `%`, вкупна вредност, наплатено.
6. **Статус на проекти (`#reports-tabs:project-status`):** преглед по проект и статус (`Planning`, `Active`, `On Hold`, `Completed`, `Cancelled`): клиент, менаџер, вкупен буџет, реален прогрес, задоцнети проекти/задачи.
7. **Работно оптоварување на вработени (`#reports-tabs:employee-workload`):** секој вработен (`/employees/:id`), оддел, статус, раководени проекти, `Active Tasks` (само не-завршени!), `Overdue Tasks`, `Completed Tasks`, `Workload Level` (`progress` индикатор).
8. **Производи со ниска залиха (`#reports-tabs:low-stock`):** производи со `stock_qty <= min_stock_qty`, поделени со јасна ознака за `Out of Stock` (`stock_qty === 0`) и `Low Stock` (`stock_qty <= min_stock_qty`), дефицит за надополнување (`max(0, min_stock_qty - stock_qty)`), набавна цена и проценет трошок за набавка.

---

## 3. Архитектонска конзистентност и верификација

1. **Единствен извор на вистината:** Reports користат истите агрегациски пресметки и истите 10 stores како Dashboard (вкупната продажба во *Продажба по месеци*, *Продажба по клиенти* и *Продажба по производи* без `Cancelled` мора до децимала да се совпаѓа со *Total Order Value* / *Sales Subtotal* на Dashboard!).
2. **`coordinators/reports-coordinator.js` (§9.5 документиран):** При монтирање на `/reports`, при промена на филтер или при мутација на некој store додека е отворено `/reports`, ги ажурира сите 8 секции преку `template` + `fill` / `ashlar-table:set-data` / `ashlar-chart:set-data`.
3. **Тестови (`tests/meridian-reports.test.js` + headless Chrome):**
   - Провери 1:1 конзистентност меѓу Dashboard KPI сумите и Reports збировите.
   - Провери исклучување на `Cancelled` нарачка од продажните извештаи, менување на статус на задача (Сценарио E → веднаш ажуриран *Работно оптоварување на вработени* и *Статус на проекти*), и URL hash навигација низ сите 8 табови (`#reports-tabs:low-stock` и сл.) при директен load.
