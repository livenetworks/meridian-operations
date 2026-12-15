# Phase 8 — Projects and Tasks Module

> **Session Scope:** **Projects** and **Tasks** (`/projects`, `/projects/:id`, `#project-modal`, `#task-modal`).

---

## 1. Mandatory MCP Consultation Before Work

Via `ln-ashlar` MCP (`version: "next"`):
- `get_component` and `get_markup`: `table`, `table-coordinator`, `list`, `progress`, `circular-progress`, `options`, `form`, `validate`, `autosave`, `modal`, `confirm`, `tabs`, `date`, `number`, `status-badge`, `empty-state`.

---

## 2. Data Fields (§4.6 & §5)

- **Projects (`projects`):** `id`, `name` (required), `description`, `customer_id` (required → `customers`), `manager_id` (required → `employees`), `start_date` (required), `due_date` (required, `>= start_date`), `status` (`Planning | Active | On Hold | Completed | Cancelled`), `priority` (`Low | Medium | High | Critical`), `budget` (`>= 0`), **computed fields (never independently edited):** `tasks_count`, `completed_tasks_count`, `overdue_tasks_count`, `progress` (`0–100`).
- **Tasks (`tasks`):** `id`, `project_id` (required → `projects`), `title` (required), `description`, `assignee_id` (→ `employees`, optional), `status` (`Todo | In Progress | Review | Completed`), `priority` (`Low | Medium | High | Critical`), `start_date`, `due_date` (`>= start_date`), `completed_at`, `is_overdue`.

---

## 3. Business Rules and Calculation (§7 & Scenario E)

1. **A task must belong to a project** (`project_id` required).
2. **Date Validation:** For every project and every task, `due_date >= start_date` applies. On violation — block saving and display an inline error (`ashlar-validate:set-custom`).
3. **Completed vs Active Tasks:** A task with `status === 'Completed'` does **not** count as an active task. A task with `status !== 'Completed'` and `due_date < today` is considered **overdue** (`overdue`).
4. **Project progress is calculated exclusively from tasks:**
   - `progress = tasks.length === 0 ? 0 : Math.round((completedTasksCount / tasks.length) * 100)` (there is no manual input field for `progress` in the project form!).
   - In the seed data and calculations, `prj-001` has 75% progress (e.g., 6 out of 8 tasks `Completed`).
5. **Employee Workload:** Every change to a task's `status` or `assignee_id` immediately updates both `projects` (`progress`, `completed_tasks_count`, `tasks_count`, `overdue_tasks_count`) **and** `employees` (`active_tasks_count`, `completed_tasks_count`, `overdue_tasks_count`, `workload_level`) (**Scenario E**).

---

## 4. Implementation

1. **`partials/projects/index.html` (`/projects`):**
   - Project list/table (`table` + `table-coordinator`), search, hash-addressable filters by `status` (`Planning`, `Active`, `On Hold`, `Completed`, `Cancelled`), `priority`, and `customer_id`, sorting by due date, budget, and `progress`.
   - Each row displays `<div data-ashlar-progress="...">{{progress}}</div>` or `circular-progress`, owner (Employee), customer (Customer), and an overdue badge if `due_date < today && status !== 'Completed' && status !== 'Cancelled'`.
   - `#project-modal` (without a manual `progress` field, with `autosave` and `validate`).
2. **`partials/projects/detail.html` (`/projects/:id`):**
   - Header with status, priority, quick project status change, customer (`/customers/{{customer_id}}`), PM (`/employees/{{manager_id}}`), budget, `data-ashlar-circular-progress` for real progress.
   - `<section id="project-tabs" data-ashlar-tabs data-ashlar-tabs-default="tasks">`:
     - **Tasks:** list/table of tasks in the project, filter by status/assignee, quick selector/action to change task status, `<a href="#task-modal">` to add a new task (with pre-filled `project_id`), `#task-modal:{{task_id}}` to edit, and Two-Element `confirm` to delete a task.
     - **Assigned Employees:** employees assigned to the project (PM + active task assignees) with their task count in this project and current total workload.
     - **Overview:** description, deadlines, budget, delay risk.
     - **Activity:** project and task activities.
   - `#task-modal` (`data-ashlar-validate`, `data-ashlar-autosave="meridian-task-form"`).
3. **`coordinators/projects-coordinator.js` (§9.5 documented):**
   - Date validation (`due_date >= start_date`), blocking deletion of a project with tasks (or consistent check), `progress` calculation, and refreshing `projects` + `employees` (**Scenario E**).
4. **Tests (`tests/meridian-projects.test.js` + headless Chrome):**
   - Verify 75% progress on an active project, adding/completing a task → immediate increase in project progress and decrease in `active_tasks_count` for the employee on the `/employees` route (Scenarios E + F), and rejection of `due_date < start_date`.
