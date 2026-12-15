# Phase 7 — Employees Module

> **Session Scope:** **Employees** (`/employees`, `/employees/:id`, `#employee-modal`).

---

## 1. Mandatory MCP Consultation Before Work

Via `ln-ashlar` MCP (`version: "next"`):
- `get_component` and `get_markup`: `table`, `table-coordinator`, `options`, `form`, `validate`, `autosave`, `modal`, `confirm`, `tabs`, `date`, `obfuscator`, `progress`, `empty-state`.

---

## 2. Data Fields (§4.7)

- **Fields:** `id`, `full_name` (required), `position` (required), `department` (required), `email` (required; `data-ashlar-obfuscator` in views), `phone` (`data-ashlar-obfuscator` in views), `hire_date`, `status` (`Active | Inactive | On Leave`), `manager_id` (self-referencing → `employees`, nullable).
- **Derived Workload Fields (§7):** `projects_count` (assigned projects as manager or participant via tasks), `active_tasks_count` (only tasks with status `!= 'Completed'`), `completed_tasks_count`, `overdue_tasks_count`, `workload_level` (`Idle | Balanced | High | Overloaded` calculated from `active_tasks_count`).

---

## 3. Implementation

1. **`partials/employees/index.html` (`/employees`):**
   - Employee directory (`table` + `table-coordinator` connected to the `employees` store), search by name/position/department, hash-addressable filters by `department` and `status` (`Active`, `Inactive`, `On Leave`), sorting by name, hire date, and `active_tasks_count`.
   - Visual workload indicator (`active_tasks_count` + `workload_level` badge / `progress`) for each employee (covering employees with no tasks vs an employee with many active tasks).
   - `#employee-modal` (`<form data-ashlar-validate data-ashlar-autosave="meridian-employee-form">`) with dynamic `<select name="manager_id" data-ashlar-options="employees">` (with a `None / Top-level` option).
2. **`partials/employees/detail.html` (`/employees/:id`):**
   - Profile card (position, department, status, manager link `/employees/{{manager_id}}`, obfuscated email and phone, `<time data-ashlar-date>` for `hire_date`).
   - KPI bar: `Active Tasks`, `Overdue Tasks`, `Completed Tasks`, `Assigned Projects`, `Workload Level`.
   - `<section id="employee-tabs" data-ashlar-tabs data-ashlar-tabs-default="tasks">`:
     - **Tasks:** tasks assigned to this employee (active and completed, with link to `/projects/:id` and due date indicator).
     - **Projects:** projects where the employee is Project Manager or has assigned tasks.
     - **Overview & Direct Reports:** directly reporting employees (if manager).
     - **Activity:** recent activities.
3. **Business Rules:**
   - An employee cannot be their own manager (`manager_id !== id`), nor can a 2-step cycle be created in the management hierarchy.
   - Do not allow deleting an employee who manages an active project or has assigned tasks without reassigning first (Two-Element `confirm` with protection and a clear message from the dictionary).
4. **Tests (`tests/meridian-employees.test.js` + headless Chrome):**
   - Employee CRUD operations, verification of manager relation (`manager_name`), display of an employee with no assigned tasks vs with active/completed tasks, detail tabs with URL hash and reload persistence.
