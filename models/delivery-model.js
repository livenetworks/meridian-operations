/**
 * Meridian Operations — Pure Project Delivery & Workforce Workload Model
 *
 * Stateless calculations for:
 * - Task overdue state relative to a reference ISO date
 * - Task-driven project progress and task counters
 * - Employee active/completed/overdue task counts, involved projects, and workload tier
 * Zero DOM, Ashlar, or IndexedDB dependencies.
 */

export const EMPLOYEE_STATUSES = Object.freeze(['Active', 'On Leave', 'Inactive']);
export const WORKLOAD_LEVELS = Object.freeze(['Idle', 'Balanced', 'High', 'Overloaded']);
export const WORKLOAD_PROGRESS_MAX = 8;

function isTempId(id) {
	return String(id || '').startsWith('_temp_');
}

export function isTaskOverdue(task, todayIso) {
	if (!task) return false;
	return Boolean(task.status !== 'Completed' && task.due_date && task.due_date < todayIso);
}

export function computeWorkloadLevel(activeTasksCount) {
	const count = Math.max(0, Math.trunc(Number(activeTasksCount) || 0));
	if (count === 0) return 'Idle';
	if (count <= 3) return 'Balanced';
	if (count <= 6) return 'High';
	return 'Overloaded';
}

export function calculateProjectProgress(tasks = []) {
	const tasks_count = tasks.length;
	const completed_tasks_count = tasks.filter((t) => t && t.status === 'Completed').length;
	const overdue_tasks_count = tasks.filter((t) => t && t.status !== 'Completed' && t.is_overdue).length;
	const progress = tasks_count === 0 ? 0 : Math.round((completed_tasks_count / tasks_count) * 100);
	return {
		tasks_count,
		completed_tasks_count,
		overdue_tasks_count,
		progress
	};
}

export function findEmployeeProjectIds(employeeId, projects = [], tasks = []) {
	if (!employeeId || isTempId(employeeId)) return [];
	const projSet = new Set();
	for (const prj of (projects || [])) {
		if (prj && prj.id != null && !isTempId(prj.id) && prj.manager_id === employeeId) {
			projSet.add(prj.id);
		}
	}
	for (const tsk of (tasks || [])) {
		if (tsk && tsk.id != null && !isTempId(tsk.id) && tsk.assignee_id === employeeId && tsk.project_id && !isTempId(tsk.project_id)) {
			projSet.add(tsk.project_id);
		}
	}
	return Array.from(projSet);
}

export function calculateEmployeeWorkload(employeeId, assignedTasks = [], projects = []) {
	const ownTasks = (assignedTasks || []).filter((t) => t && (t.assignee_id === undefined || t.assignee_id === employeeId));
	const active_tasks_count = ownTasks.filter((t) => t.status !== 'Completed').length;
	const completed_tasks_count = ownTasks.filter((t) => t.status === 'Completed').length;
	const overdue_tasks_count = ownTasks.filter((t) => t.status !== 'Completed' && t.is_overdue).length;
	const tasksWithAssignee = ownTasks.map((t) => (t.assignee_id === undefined ? { ...t, assignee_id: employeeId } : t));

	return {
		projects_count: findEmployeeProjectIds(employeeId, projects, tasksWithAssignee).length,
		active_tasks_count,
		completed_tasks_count,
		overdue_tasks_count,
		workload_level: computeWorkloadLevel(active_tasks_count)
	};
}

export function validateEmployeeHierarchy(employees = [], employeeId = '', managerId = null) {
	const empId = String(employeeId || '').trim();
	const mgrId = managerId == null ? '' : String(managerId).trim();
	if (!mgrId) return { ok: true, error: '' };
	if (empId && mgrId === empId) return { ok: false, error: 'manager_self' };

	const byId = new Map();
	for (const emp of (employees || [])) {
		if (emp && emp.id != null && !isTempId(emp.id)) byId.set(String(emp.id), emp);
	}
	if (!byId.has(mgrId)) return { ok: false, error: 'manager_missing' };

	if (empId) {
		const visited = new Set([empId]);
		let curId = mgrId;
		while (curId) {
			if (curId === empId) return { ok: false, error: 'manager_cycle' };
			if (visited.has(curId)) break;
			visited.add(curId);
			const cur = byId.get(curId);
			curId = cur && cur.manager_id != null ? String(cur.manager_id).trim() : '';
		}
	}
	return { ok: true, error: '' };
}

export function reconcileDeliveryRollups({ employees = [], projects = [], tasks = [] } = {}, todayIso = new Date().toISOString().slice(0, 10)) {
	const taskPatches = [];
	const projectPatches = [];
	const employeePatches = [];

	const tasksByProject = new Map();
	const tasksByAssignee = new Map();

	for (const tsk of tasks) {
		if (!tsk || tsk.id == null || isTempId(tsk.id)) continue;
		const is_overdue = isTaskOverdue(tsk, todayIso);
		if (tsk.is_overdue !== is_overdue) {
			taskPatches.push({ id: tsk.id, data: { is_overdue } });
		}
		const effective = { ...tsk, is_overdue };
		const pList = tasksByProject.get(tsk.project_id) || [];
		pList.push(effective);
		tasksByProject.set(tsk.project_id, pList);

		if (tsk.assignee_id) {
			const aList = tasksByAssignee.get(tsk.assignee_id) || [];
			aList.push(effective);
			tasksByAssignee.set(tsk.assignee_id, aList);
		}
	}

	const cleanProjects = projects.filter((p) => p && p.id != null && !isTempId(p.id));
	for (const prj of cleanProjects) {
		const next = calculateProjectProgress(tasksByProject.get(prj.id) || []);
		if (
			prj.tasks_count !== next.tasks_count ||
			prj.completed_tasks_count !== next.completed_tasks_count ||
			prj.overdue_tasks_count !== next.overdue_tasks_count ||
			prj.progress !== next.progress
		) {
			projectPatches.push({ id: prj.id, data: next });
		}
	}

	for (const emp of employees) {
		if (!emp || emp.id == null || isTempId(emp.id)) continue;
		const next = calculateEmployeeWorkload(emp.id, tasksByAssignee.get(emp.id) || [], cleanProjects);
		if (
			emp.projects_count !== next.projects_count ||
			emp.active_tasks_count !== next.active_tasks_count ||
			emp.completed_tasks_count !== next.completed_tasks_count ||
			emp.overdue_tasks_count !== next.overdue_tasks_count ||
			emp.workload_level !== next.workload_level
		) {
			employeePatches.push({ id: emp.id, data: next });
		}
	}

	return { taskPatches, projectPatches, employeePatches };
}
