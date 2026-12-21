# Phase 4 — Products & Product Categories Module

> **Session Scope:** **Products** and separate **Product Categories** records (`/products`, `/products/:id`, `#product-modal`, `#category-modal`).

### Execution and acceptance summary

- **Stage A (Data Layer & Guards):** Extended `models/catalog-model.js` (acyclic local `round2`, duplicate key checks, margin helper) and `models/persistence-model.js` (`description` default, trimmed `name`/`sku`/`code`, immediate `stock_state` for non-negative inputs without clamping negatives). Generalized `coordinators/relations-coordinator.js` with table-driven `DELETE_GUARDS` (`customers`, `product_categories`, `products`), `order_items` index hydration, read-only `records()`/`isLoaded()` helpers, and `products`/`order_items` presenters. Added stock labels to `#meridian-data-layer` and aligned coordinator IDs (`#products`, `#product_categories`) with hash-backed search hosts.
- **Stage B (UI, Coordinator & E2E):** Authored `partials/products/shared.html` (route-scoped `#product-overlays` hosting `#product-modal`, `#category-modal`, and `#product-dict`), `partials/products/index.html` (`#products-tabs:catalog` and `#products-tabs:categories` with combined filters, canonical sort icons, Two-Element `confirm` delete, and empty states), `partials/products/detail.html` (4 KPI cards, overview `meta-grid`, `order_items` history showing historical `unit_price`, and `activity_logs`), and `coordinators/products-coordinator.js` (`§9.5`, `defineAttrs`/`attrSpec`, `bootCategoryValues` cold-load hash snapshot, `ashlar-validate:set-custom` / `clear-custom` uniqueness checks, autosave draft preservation on prevented submits, and `form.getAttribute('id')` safe form identification). Verified `npm run build`, 22/22 unit tests (`tests/meridian-products.test.js` + existing suites), and all three headless Chrome suites including Scenario C historical prices and delete protections.

---

## 1. Mandatory MCP Consultation Before Work

Via `ln-ashlar` MCP (`version: "next"`):
- `get_component` and `get_markup`: `table`, `table-coordinator`, `tabs`, `options`, `form`, `validate`, `autosave`, `modal`, `confirm`, `search`, `filter`, `sort`, `number`, `status-badge`, `empty-state`.

---

## 2. Data Fields (§4.3)

- **Product Categories (`product_categories`):** `id`, `name` (required, unique), `code` (required), `description`.
- **Products (`products`):** `id`, `name` (required), `sku` (required, **unique**), `category_id` (required → `product_categories`), `description`, `sale_price` (`>= 0`), `cost_price` (`>= 0`), `stock_qty` (integer `>= 0`), `min_stock_qty` (integer `>= 0`), `status` (`Active | Inactive | Discontinued`), computed `stock_state` (`in_stock | low_stock | out_of_stock`).

---

## 3. Implementation and Business Rules (§7)

1. **`partials/products/index.html`:**
   - Hash-addressable `<section id="products-tabs" data-ashlar-tabs data-ashlar-tabs-default="catalog">`:
     - **Tab 1 (`catalog`):** Products table with search (`name`, `sku`), filters by `category_id`, `status` (`Active`, `Inactive`, `Discontinued`), and `stock_state` (`In Stock`, `Low Stock`, `Out of Stock`) with hash persistence; sorting by name, SKU, price, stock; clear status badges for **Low Stock** (`0 < stock_qty <= min_stock_qty`, `.badge.warning`) and **Out of Stock** (`stock_qty === 0`, `.badge.error`), and indication for `Inactive`/`Discontinued`.
     - **Tab 2 (`categories`):** Separate CRUD table/list for `product_categories` (`#category-modal`, create, edit, Two-Element `confirm` delete with protection if the category contains products).
   - `#product-modal`: Dynamic `<select name="category_id" data-ashlar-options="product_categories">` with `data-ashlar-validate` and `data-ashlar-autosave="meridian-product-form"`.
2. **`partials/products/detail.html` (`/products/:id`):**
   - Core details, category (from `product_categories`), margin/cost vs sale price (`data-ashlar-number`), stock vs minimum quantity with status indication, and an overview of orders containing the product (showing the historical `unit_price` from `order_items`).
3. **Coordination and business rules (`coordinators/products-coordinator.js`, documented per §9.5):**
   - **SKU uniqueness:** Before saving (`before-create` / `before-update` or `validate`), check whether another record exists in `products` with the same `sku.trim().toLowerCase()`. If so, cancel the save and set an inline error on the `sku` field (`ashlar-validate:set-custom`).
   - **Non-negative stock:** Ensure `stock_qty >= 0` and `min_stock_qty >= 0`; automatically compute `stock_state`: `stock_qty === 0 ? 'out_of_stock' : (stock_qty <= min_stock_qty ? 'low_stock' : 'in_stock')`.
   - **Deletion protection:** Disallow deleting a category that contains products, and disallow deleting a product referenced by existing `order_items`.
   - **Scenario C:** Changing a product's name refreshes the catalog and presenters (including in the `order_items` display); changing `sale_price` updates only the product's price, while **already saved `order_items.unit_price` values remain unchanged**.
4. **Tests (`tests/meridian-products.test.js` + headless Chrome):**
   - Verify CRUD for categories and products, duplicate SKU rejection, blocking `stock_qty < 0`, filters for Low Stock / Out of Stock / Inactive, and Scenario C (historical price in an existing order remains preserved).
