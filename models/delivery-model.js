/**
 * Meridian Operations — Pure Project Delivery & Workforce Workload Model
 *
 * Stateless calculations for:
 * - Task overdue state relative to a reference ISO date
 * - Task-driven project progress and task counters
 * - Employee active/completed/overdue task counts, involved projects, and workload tier
 * Zero DOM, Ashlar, or IndexedDB dependencies.
 */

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
	const overdue_tasks_count = tasks.filter((t) => t && t.is_overdue).length;
	const progress = tasks_count === 0 ? 0 : Math.round((completed_tasks_count / tasks_count) * 100);
	return {
		tasks_count,
		completed_tasks_count,
		overdue_tasks_count,
		progress
	};
}

export function calculateEmployeeWorkload(employeeId, assignedTasks = [], projects = []) {
	const active_tasks_count = assignedTasks.filter((t) => t && t.status !== 'Completed').length;
	const completed_tasks_count = assignedTasks.filter((t) => t && t.status === 'Completed').length;
	const overdue_tasks_count = assignedTasks.filter((t) => t && t.is_overdue).length;

	const projSet = new Set();
	for (const prj of projects) {
		if (prj && prj.id != null && prj.manager_id === employeeId) projSet.add(prj.id);
	}
	for (const tsk of assignedTasks) {
		if (tsk && tsk.project_id) projSet.add(tsk.project_id);
	}

	return {
		projects_count: projSet.size,
		active_tasks_count,
		completed_tasks_count,
		overdue_tasks_count,
		workload_level: computeWorkloadLevel(active_tasks_count)
	};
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
