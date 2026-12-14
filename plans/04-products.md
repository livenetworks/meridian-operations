# Фаза 4 — Products & Product Categories модул

> **Опсег на сесијата:** **Products** и посебните **Product Categories** записи (`/products`, `/products/:id`, `#product-modal`, `#category-modal`).

---

## 1. Задолжителна MCP консултација пред работа

Преку `ln-ashlar` MCP (`version: "next"`):
- `get_component` и `get_markup`: `table`, `table-coordinator`, `tabs`, `options`, `form`, `validate`, `autosave`, `modal`, `confirm`, `search`, `filter`, `sort`, `number`, `status-badge`, `empty-state`.

---

## 2. Податочни полиња (§4.3)

- **Product Categories (`product_categories`):** `id`, `name` (required, unique), `code` (required), `description`.
- **Products (`products`):** `id`, `name` (required), `sku` (required, **unique**), `category_id` (required → `product_categories`), `description`, `sale_price` (`>= 0`), `cost_price` (`>= 0`), `stock_qty` (integer `>= 0`), `min_stock_qty` (integer `>= 0`), `status` (`Active | Inactive | Discontinued`), пресметан `stock_state` (`in_stock | low_stock | out_of_stock`).

---

## 3. Имплементација и деловни правила (§7)

1. **`partials/products/index.html`:**
   - Hash-адресибилен `<section id="products-tabs" data-ashlar-tabs data-ashlar-tabs-default="catalog">`:
     - **Tab 1 (`catalog`):** Табела на производи со search (`name`, `sku`), филтри по `category_id`, `status` (`Active`, `Inactive`, `Discontinued`), и `stock_state` (`In Stock`, `Low Stock`, `Out of Stock`) со hash зачувување; сортирање по име, SKU, цена, залиха; јасни статусни беџови за **Low Stock** (`0 < stock_qty <= min_stock_qty`, `.badge.warning`) и **Out of Stock** (`stock_qty === 0`, `.badge.error`), и индикација за `Inactive`/`Discontinued`.
     - **Tab 2 (`categories`):** Посебна CRUD табела/листа за `product_categories` (`#category-modal`, креирање, измена, Two-Element `confirm` бришење со заштита доколку има производи во категоријата).
   - `#product-modal`: Динамички `<select name="category_id" data-ashlar-options="product_categories">` со `data-ashlar-validate` и `data-ashlar-autosave="meridian-product-form"`.
2. **`partials/products/detail.html` (`/products/:id`):**
   - Основни податоци, категорија (од `product_categories`), маржа/набавна vs продажна цена (`data-ashlar-number`), залиха vs минимална количина со статусна индикација, и преглед на нарачки каде што се појавува производот (со приказ на историската `unit_price` од `order_items`).
3. **Координација и деловни правила (`coordinators/products-coordinator.js`, документирано по §9.5):**
   - **SKU уникатност:** Пред зачувување (`before-create` / `before-update` или `validate`), провери дали постои друг запис во `products` со ист `sku.trim().toLowerCase()`. Ако постои, откажи го записот и постави inline грешка на `sku` полето (`ashlar-validate:set-custom`).
   - **Не-негативна залиха:** Осигурај `stock_qty >= 0` и `min_stock_qty >= 0`; автоматски пресметај `stock_state`: `stock_qty === 0 ? 'out_of_stock' : (stock_qty <= min_stock_qty ? 'low_stock' : 'in_stock')`.
   - **Заштита при бришење:** Не дозволувај бришење категорија што содржи производи, ниту бришење производ што е референциран во постојни `order_items`.
   - **Сценарио C:** При промена на име на производ се освежуваат каталогот и presenters (вклучително во `order_items` приказот); при промена на `sale_price` се менува само цената на производот, а **веќе зачуваните `order_items.unit_price` остануваат непроменети**.
4. **Тестови (`tests/meridian-products.test.js` + headless Chrome):**
   - Провери CRUD за категории и производи, одбивање дупликат SKU, блокирање `stock_qty < 0`, филтри за Low Stock / Out of Stock / Inactive, и Сценарио C (историската цена во постојна нарачка останува зачувана).
