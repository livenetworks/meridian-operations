# Meridian Operations — Ashlar Demo Application

> **Meridian Operations** is a reference **Enterprise Operations Management System** demo application for **[Ashlar (`@livenetworks/ashlar`)](https://ashlar.software/)** ([`livenetworks/ln-ashlar`](https://github.com/livenetworks/ln-ashlar)), built to demonstrate how complex, long-lived B2B business applications are constructed with the Ashlar DOM-first architecture without SPA JavaScript frameworks.

---

## Why Does This Demo Exist?

This application demonstrates real-world business workflows with **Ashlar 3.0 (`Enterprise Edge` · `Light` · `Compact`)**:

- **Declarative HTML + SPA Navigation:** `include` and `router` manage a persistent app shell (`data-ashlar-route-keep` header, sidebar, notifications) and route outlet (`#app-outlet`) with the History API and deep-link URL routes.
- **Compound `#hash` State & Forms:** Hash deep-linking for modals (`#system-info-modal`, `#...-modal:id`) and tabs (`#...-tabs:panel`), search/filter/sort via hash, `validate`, and `autosave` on forms.
- **Local Data Layer (IndexedDB):** `data-store` and `data-coordinator` persist data locally, maintain consistency across modules without reloads, and support a full Demo Reset.
- **Minimal JavaScript:** Only small, event-driven IIFE coordinators where business rules go beyond the declarative capabilities of the components.

---

## Business Domain & Modules

Meridian Operations models a B2B product distribution and business services company across **8 interconnected modules** and **10 relational entities** (990 initial records):

1. **Dashboard (`/`)** — Live KPI metrics, monthly revenue, order/project status, top customers, low stock alerts, and recent activity.
2. **Customers (`/customers`, `/customers/:id`)** — Corporate customers, credit limits, order history, receivables, and delete protection.
3. **Products (`/products`, `/products/:id`)** — Product catalog and separate categories, unique SKU, stock tracking, and historical prices in orders.
4. **Orders (`/orders`, `/orders/new`, `/orders/:id`, `/orders/:id/edit`)** — Orders with dynamic line items (`repeater`), calculations, rules for `Suspended` customers, and statuses.
5. **Payments (`/payments`, `/payments/:id`)** — Payment records linked to orders, overpayment protection, and `Refunded` impact on balance.
6. **Employees (`/employees`, `/employees/:id`)** — Employee directory, management hierarchy, assigned projects/tasks, and workload.
7. **Projects & Tasks (`/projects`, `/projects/:id`)** — Projects, tasks, employee assignments, deadlines, and progress computed from tasks.
8. **Reports (`/reports`)** — 8 reports based on the same IndexedDB data as the other modules.

---

## Installation & Local Startup

Prerequisites: [Node.js](https://nodejs.org/) v20+ and the sibling `@livenetworks/ashlar` package (`../ln-ashlar`, referenced via `"@livenetworks/ashlar": "file:../ln-ashlar"`).

```bash
# 1. Install dependencies (pulls @livenetworks/ashlar from ../ln-ashlar)
npm install

# 2. Copy Ashlar dist packages and compile dist/app.css from scss/main.scss
npm run build

# 3. Start local Node server with SPA deep-link support
npm start
# → http://127.0.0.1:3000/

# (Optional with Laragon Apache + .htaccess):
# → http://meridian-operations.test/

# 4. Run unit tests and headless Chromium integration tests
npm test
npm run test:headless
```

---

## Project Structure & Development Plan

```text
meridian-operations/
├── index.html               # Main SPA shell and declarative route templates
├── partials/                # External HTML partials (shell + modules + not-found)
├── models/                  # Pure stateless domain & rollup calculation models (zero DOM/IDB)
├── coordinators/            # Thin event-driven Layer-2 Ashlar coordinators
├── scss/                    # Local Enterprise Edge styles (tokens & mixins from Ashlar)
├── assets/                  # Favicons and static assets
├── tests/                   # Unit tests for attributes, routes, and business rules
├── plans/                   # Phased plan (00-MASTER-PLAN + Phases 2–11)
├── build.mjs                # Sync @livenetworks/ashlar/dist + SCSS build
├── server.mjs               # Static Node HTTP server with SPA fallback
└── package.json
```

The detailed specification for the phases (Phases 2–11) is stored in [`plans/00-MASTER-PLAN.md`](./plans/00-MASTER-PLAN.md).

---

## License

Reference demo application for [@livenetworks/ashlar](https://github.com/livenetworks/ln-ashlar) (GPL-3.0-or-later).
