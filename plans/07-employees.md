# Фаза 7 — Employees модул

> **Опсег на сесијата:** **Employees** (`/employees`, `/employees/:id`, `#employee-modal`).

---

## 1. Задолжителна MCP консултација пред работа

Преку `ln-ashlar` MCP (`version: "next"`):
- `get_component` и `get_markup`: `table`, `table-coordinator`, `options`, `form`, `validate`, `autosave`, `modal`, `confirm`, `tabs`, `date`, `obfuscator`, `progress`, `empty-state`.

---

## 2. Податочни полиња (§4.7)

- **Полиња:** `id`, `full_name` (required), `position` (required), `department` (required), `email` (required; `data-ashlar-obfuscator` во прикази), `phone` (`data-ashlar-obfuscator` во прикази), `hire_date`, `status` (`Active | Inactive | On Leave`), `manager_id` (self-referencing → `employees`, nullable).
- **Изведени полиња за оптоварување (§7):** `projects_count` (доделени проекти како менаџер или учесник преку задачи), `active_tasks_count` (само задачи со статус `!= 'Completed'`), `completed_tasks_count`, `overdue_tasks_count`, `workload_level` (`Idle | Balanced | High | Overloaded` пресметано од `active_tasks_count`).

---

## 3. Имплементација

1. **`partials/employees/index.html` (`/employees`):**
   - Директориум на вработени (`table` + `table-coordinator` поврзана со `employees` store), пребарување по име/позиција/оддел, hash-адресибилни филтри по `department` и `status` (`Active`, `Inactive`, `On Leave`), сортирање по име, датум на вработување и `active_tasks_count`.
   - Визуелен индикатор за оптоварување (`active_tasks_count` + `workload_level` badge / `progress`) за секој вработен (покривајќи ги вработените без задачи vs вработен со многу активни задачи).
   - `#employee-modal` (`<form data-ashlar-validate data-ashlar-autosave="meridian-employee-form">`) со динамички `<select name="manager_id" data-ashlar-options="employees">` (со опција `None / Top-level`).
2. **`partials/employees/detail.html` (`/employees/:id`):**
   - Профил картичка (позиција, оддел, статус, менаџер линк `/employees/{{manager_id}}`, обфускиран е-маил и телефон, `<time data-ashlar-date>` за `hire_date`).
   - KPI лента: `Active Tasks`, `Overdue Tasks`, `Completed Tasks`, `Assigned Projects`, `Workload Level`.
   - `<section id="employee-tabs" data-ashlar-tabs data-ashlar-tabs-default="tasks">`:
     - **Tasks:** задачи доделени на овој вработен (активни и завршени, со линк до `/projects/:id` и ознака за рок).
     - **Projects:** проекти каде што вработениот е Project Manager или има доделени задачи.
     - **Overview & Direct Reports:** директно подредени вработени (ако е менаџер).
     - **Activity:** последни активности.
3. **Деловни правила:**
   - Вработен не може да биде свој сопствен менаџер (`manager_id !== id`), ниту да се направи 2-чекорен циклус во менаџмент хиерархијата.
   - Не дозволувај бришење вработен што раководи со активен проект или има доделени задачи без прво префрлање (Two-Element `confirm` со заштита и јасна порака од речникот).
4. **Тестови (`tests/meridian-employees.test.js` + headless Chrome):**
   - CRUD операции на вработен, проверка на менаџер релација (`manager_name`), приказ на вработен без доделени задачи vs со активни/завршени задачи, детални табови со URL hash и reload перзистенција.
