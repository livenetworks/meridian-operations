# Meridian Operations — Ashlar Demo Application

> **Meridian Operations** е референтна **Enterprise Operations Management System** демо-апликација за **[Ashlar (`@livenetworks/ashlar`)](https://ashlar.software/)** ([`livenetworks/ln-ashlar`](https://github.com/livenetworks/ln-ashlar)), создадена да демонстрира како комплексни, долготрајни B2B деловни апликации се градат со Ashlar DOM-first архитектурата без SPA JavaScript framework-ови.

---

## Зошто постои ова демо?

Оваа апликација демонстрира реални деловни текови со **Ashlar 3.0 (`Enterprise Edge` · `Light` · `Compact`)**:

- **Декларативен HTML + SPA навигација:** `include` и `router` управуваат со постојан app shell (`data-ashlar-route-keep` header, sidebar, notifications) и route outlet (`#app-outlet`) со History API и deep-link URL рути.
- **Compound `#hash` состојба и форми:** hash deep-linking за модали (`#system-info-modal`, `#...-modal:id`) и табови (`#...-tabs:panel`), search/filter/sort преку hash, `validate` и `autosave` на форми.
- **Локален податочен слој (IndexedDB):** `data-store` и `data-coordinator` ги чуваат податоците локално, одржуваат конзистентност низ модулите без reload и овозможуваат целосен Demo Reset.
- **Минимален JavaScript:** само мали, event-driven IIFE координатори каде што деловните правила ги надминуваат декларативните можности на компонентите.

---

## Бизнис домен и модули

Meridian Operations моделира B2B компанија за дистрибуција на производи и деловни услуги преку **8 поврзани модули** и **10 релациони ентитети** (990 почетни записи):

1. **Dashboard (`/`)** — Реални KPI бројки, приходи по месеци, статус на нарачки/проекти, топ клиенти, ниска залиха и последни активности.
2. **Customers (`/customers`, `/customers/:id`)** — Корпоративни клиенти, кредитни лимити, историја на нарачки, побарувања и заштита при бришење.
3. **Products (`/products`, `/products/:id`)** — Каталог на производи и одделни категории, уникатен SKU, следење на залиха и историски цени во нарачки.
4. **Orders (`/orders`, `/orders/new`, `/orders/:id`, `/orders/:id/edit`)** — Нарачки со динамички ставки (`repeater`), пресметки, правила за `Suspended` клиенти и статуси.
5. **Payments (`/payments`, `/payments/:id`)** — Евиденција на плаќања поврзани со нарачки, заштита од прекумерно плаќање и `Refunded` влијание врз салдото.
6. **Employees (`/employees`, `/employees/:id`)** — Директориум на вработени, менаџмент хиерархија, доделени проекти/задачи и работно оптоварување.
7. **Projects & Tasks (`/projects`, `/projects/:id`)** — Проекти, задачи, доделување вработени, рокови и прогрес пресметан од задачите.
8. **Reports (`/reports`)** — 8 извештаи базирани врз истите IndexedDB податоци како останатите модули.

---

## Инсталација и локално стартување

Предуслов: [Node.js](https://nodejs.org/) v20+ и соседниот `@livenetworks/ashlar` пакет (`../ln-ashlar`, референциран преку `"@livenetworks/ashlar": "file:../ln-ashlar"`).

```bash
# 1. Инсталирај зависности (повлекува @livenetworks/ashlar од ../ln-ashlar)
npm install

# 2. Копирај ги Ashlar dist пакетите и компајлирај dist/app.css од scss/main.scss
npm run build

# 3. Стартувај локален Node сервер со SPA deep-link поддршка
npm start
# → http://127.0.0.1:3000/

# (Опционално со Laragon Apache + .htaccess):
# → http://meridian-operations.test/

# 4. Пушти unit тестови
npm test
```

---

## Структура на проектот и план за развој

```text
meridian-operations/
├── index.html               # Главен SPA shell и декларативни route шаблони
├── partials/                # Надворешни HTML partials (shell + модули + not-found)
├── coordinators/            # Минимални event-driven IIFE координатори
├── scss/                    # Локални Enterprise Edge стилови (tokens & mixins од Ashlar)
├── assets/                  # Фавикони и статички средства
├── tests/                   # Unit тестови за атрибути, рути и бизнис правила
├── plans/                   # План по фази (00-MASTER-PLAN + Фази 2–11)
├── build.mjs                # Sync на @livenetworks/ashlar/dist + SCSS build
├── server.mjs               # Статичен Node HTTP сервер со SPA fallback
└── package.json
```

Деталната спецификација за преостанатите фази (Фази 2–11) е зачувана во [`plans/00-MASTER-PLAN.md`](./plans/00-MASTER-PLAN.md).

---

## Лиценца

Референтна демо-апликација за [@livenetworks/ashlar](https://github.com/livenetworks/ln-ashlar) (GPL-3.0-or-later).
