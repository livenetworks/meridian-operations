# Фаза 11 — Финална проверка и чистење на старите демоа

> **Опсег на сесијата:** Целосна end-to-end проверка на Meridian Operations (сите рути, сите 10 ентитети, сите деловни правила §7, сите сценарија A–F, IndexedDB, Reset, responsive, конзола, минималност на JS), документација ([README.md](../README.md)) и **тек по 100% успешна проверка** — отстранување на старите `Reactive Workspace` и `DocuFlow / SPA` демоа. `Admin` и `Presentation` остануваат недопрени и функционални.

---

## Дел А — End-to-End верификација на Meridian Operations (пред какво било бришење)

1. **Проверка на сите рути (директно отворање + SPA навигација + Back/Forward + `#hash`):**
   - `/` (Dashboard)
   - `/customers` и `/customers/cus-001`
   - `/products` и `/products/prd-001`
   - `/orders`, `/orders/new`, `/orders/ord-001`, `/orders/ord-001/edit`
   - `/payments` и `/payments/pay-001`
   - `/projects` и `/projects/prj-001`
   - `/employees` и `/employees/emp-001`
   - `/reports` (+ сите `#reports-tabs:...` табови)
   - `*` → `partials/not-found.html`
2. **Проверка на сите 6 сценарија за реактивност (Сценарија A–F):**
   - **A:** Промена на име на клиент → веднаш видлива во Customers, Customer detail, Orders, Payments, Projects, Dashboard и Reports.
   - **B:** Измена на ставка/количина во нарачка → ажурирани `Subtotal`, `Tax`, `Total`, `Paid`, `Outstanding`, `Customer balance`, Dashboard и Reports.
   - **C:** Промена на име/цена на производ → името се освежува секаде, **историската `unit_price` во веќе креираните нарачки останува зачувана**.
   - **D:** Креирање/измена/`Refunded`/бришење плаќање → ажурирани `Order paid/outstanding`, `Customer open receivables`, Dashboard и Reports (а `Pending`/`Failed` не се бројат како наплатени; прекумерно плаќање блокирано).
   - **E:** Промена на статус/носител на задача → ажуриран `project.progress`, активни/задоцнети задачи, `employee.workload`, Dashboard и Reports.
   - **F:** Сите горенаведени промени преживуваат преминување низ рути без reload и `page.reload()` преку IndexedDB.
3. **Проверка на Demo Reset:**
   - По модификации низ модулите, изврши `#reset-demo-modal` Reset → сите 10 stores се враќаат на конзистентните 990 почетни записи и после reload остануваат на почетната состојба.
4. **Техничка и визуелна ревизија:**
   - Responsive проверка на desktop (`1440×900`) и mobile (`390×844` — sidebar drawer + scrim).
   - `0` `console.error`, `0` `console.warn` од `[data-ashlar-debug]` (`verifyDOM`), `0` `pageerror`, `0` неуспешни HTTP барања.
   - Проверка дека секој `data-ashlar-*` атрибут е во `VALID_ATTRIBUTES`, нула raw hex бои во SCSS, сите custom координатори се мали IIFE медијатори без сопствен store/router/DOM renderer.
   - Напиши го [README.md](../README.md) за `./` (архитектура, рути, 10 ентитети, правила, координатори §9.5 и ресетирање).

---

## Дел Б — Отстранување на старите Reactive Workspace и DocuFlow / SPA демоа

> **Услов:** Почни го Дел Б **само** откако сите проверки во Дел А ќе поминат 100%!

1. Провери ги сите постојни референци со `Select-String` (за `reactive-showcase`, `demo/spa`, `docuflow`) пред бришење.
2. Во соседниот `../ln-ashlar` отстрани ги:
   - `../ln-ashlar/demo/reactive-showcase/`
   - `demo/spa/` (и `demo/docuflow/` доколку постојат остатоци).
3. Ажурирај ги референците и рутите:
   - [package.json](../../ln-ashlar/package.json): отстрани `build:demo-spa` и `build:demo-reactive` од `build:demos` (задржи `build:demo-index`, `build:demo-admin`, `build:demo-landing`, `build:demo-meridian`).
   - [demo/index.html](../../ln-ashlar/demo/index.html): отстрани ги картичките за Reactive Workspace и DocuFlow / SPA (остануваат Admin, Presentation и Meridian Operations), па пушти `npm run build:demo-index`.
   - [server.ts](../../ln-ashlar/server.ts), [worker.ts](../../ln-ashlar/worker.ts), [worker.test.ts](../../ln-ashlar/worker.test.ts) и тестовите што ги повикувале отстранетите демоа.
   - Провери `demo/admin/` и `demo/landing/` дека се **целосно недопрени и функционални** (`npm run build:demos`).
4. **Финална пакета на проверки:**
   - `npm test`
   - `npm run lint:server`
   - `npm run test:server`
   - `npm run build:demos`
   - `npm run check:doc-links`
   - Headless Chrome smoke check на `/`, `/admin/`, `/landing/` (Presentation) и `/`.
5. Прикажи финален македонски извештај за целосната апликација и завршеното чистење.
