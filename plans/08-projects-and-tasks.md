# Фаза 8 — Projects и Tasks модул

> **Опсег на сесијата:** **Projects** и **Tasks** (`/projects`, `/projects/:id`, `#project-modal`, `#task-modal`).

---

## 1. Задолжителна MCP консултација пред работа

Преку `ln-ashlar` MCP (`version: "next"`):
- `get_component` и `get_markup`: `table`, `table-coordinator`, `list`, `progress`, `circular-progress`, `options`, `form`, `validate`, `autosave`, `modal`, `confirm`, `tabs`, `date`, `number`, `status-badge`, `empty-state`.

---

## 2. Податочни полиња (§4.6 & §5)

- **Projects (`projects`):** `id`, `name` (required), `description`, `customer_id` (required → `customers`), `manager_id` (required → `employees`), `start_date` (required), `due_date` (required, `>= start_date`), `status` (`Planning | Active | On Hold | Completed | Cancelled`), `priority` (`Low | Medium | High | Critical`), `budget` (`>= 0`), **пресметани полиња (никогаш независно едитирани):** `tasks_count`, `completed_tasks_count`, `overdue_tasks_count`, `progress` (`0–100`).
- **Tasks (`tasks`):** `id`, `project_id` (required → `projects`), `title` (required), `description`, `assignee_id` (→ `employees`, опционално), `status` (`Todo | In Progress | Review | Completed`), `priority` (`Low | Medium | High | Critical`), `start_date`, `due_date` (`>= start_date`), `completed_at`, `is_overdue`.

---

## 3. Деловни правила и пресметка (§7 & Сценарио E)

1. **Task мора да припаѓа на проект** (`project_id` задолжителен).
2. **Валидација на датуми:** За секој проект и за секоја задача важи `due_date >= start_date`. При кршење — блокирај зачувување и прикажи inline грешка (`ashlar-validate:set-custom`).
3. **Завршени vs активни задачи:** Задача со `status === 'Completed'` **не** се брои како активна задача. Задача со `status !== 'Completed'` и `due_date < today` се смета за **задоцнета (`overdue`)**.
4. **Прогресот на проектот се пресметува исклучиво од задачите:**
   - `progress = tasks.length === 0 ? 0 : Math.round((completedTasksCount / tasks.length) * 100)` (во формулата на проектот нема рачно input поле за `progress`!).
   - Во seed податоците и пресметките `prj-001` има 75% прогрес (на пр. 6 од 8 задачи `Completed`).
5. **Работно оптоварување на вработени:** Секоја промена на `status` или `assignee_id` на задача веднаш ги ажурира и `projects` (`progress`, `completed_tasks_count`, `tasks_count`, `overdue_tasks_count`) **и** `employees` (`active_tasks_count`, `completed_tasks_count`, `overdue_tasks_count`, `workload_level`) (**Сценарио E**).

---

## 4. Имплементација

1. **`partials/projects/index.html` (`/projects`):**
   - Листа/табела на проекти (`table` + `table-coordinator`), пребарување, hash-адресибилни филтри по `status` (`Planning`, `Active`, `On Hold`, `Completed`, `Cancelled`), `priority`, и `customer_id`, сортирање по краен рок, буџет и `progress`.
   - Секој ред прикажува `<div data-ashlar-progress="...">{{progress}}</div>` или `circular-progress`, сопственик (Employee), клиент (Customer) и беџ за задоцнет рок доколку `due_date < today && status !== 'Completed' && status !== 'Cancelled'`.
   - `#project-modal` (без рачно поле за `progress`, со `autosave` и `validate`).
2. **`partials/projects/detail.html` (`/projects/:id`):**
   - Заглавие со статус, приоритет, брза промена на статус на проект, клиент (`/customers/{{customer_id}}`), PM (`/employees/{{manager_id}}`), буџет, `data-ashlar-circular-progress` за реален прогрес.
   - `<section id="project-tabs" data-ashlar-tabs data-ashlar-tabs-default="tasks">`:
     - **Tasks:** листа/табела на задачи во проектот, филтер по статус/носител, брз селектор/акција за промена на статус на задача, `<a href="#task-modal">` за додавање нова задача (со пре-пополнет `project_id`), `#task-modal:{{task_id}}` за измена, и Two-Element `confirm` за бришење задача.
     - **Assigned Employees:** доделени вработени на проектот (PM + активни носители на задачи) со број на нивни задачи во овој проект и тековно вкупно оптоварување.
     - **Overview:** опис, рокови, буџет, ризик од доцнење.
     - **Activity:** активности на проектот и задачите.
   - `#task-modal` (`data-ashlar-validate`, `data-ashlar-autosave="meridian-task-form"`).
3. **`coordinators/projects-coordinator.js` (§9.5 документиран):**
   - Валидација на датуми (`due_date >= start_date`), блокирање бришење проект со задачи (или конзистентна проверка), пресметка на `progress` и освежување на `projects` + `employees` (**Сценарио E**).
4. **Тестови (`tests/meridian-projects.test.js` + headless Chrome):**
   - Проверка на 75% прогрес на активен проект, додавање/завршување задача → моментален пораст на прогресот на проектот и намалување на `active_tasks_count` кај вработениот на рутата `/employees` (Сценарија E + F), и одбивање на `due_date < start_date`.
