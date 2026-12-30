/**
 * Meridian Operations — Pure Project Delivery & Workforce Workload Model
 * Stateless rules for overdue state, project progress, delay risk, validation,
 * team rosters, employee workload, hierarchy cycles, and delivery rollups.
 */
import { isTempId, liveRecords, liveIdSet, hasChanged, todayIso as defaultTodayIso } from './_shared.js';

export const EMPLOYEE_STATUSES = Object.freeze(['Active', 'On Leave', 'Inactive']);
export const WORKLOAD_LEVELS = Object.freeze(['Idle', 'Balanced', 'High', 'Overloaded']);
export const WORKLOAD_PROGRESS_MAX = 8;
export const PROJECT_STATUSES = Object.freeze(['Planning', 'Active', 'On Hold', 'Completed', 'Cancelled']);
export const PROJECT_PRIORITIES = Object.freeze(['Low', 'Medium', 'High', 'Critical']);
export const TASK_STATUSES = Object.freeze(['Todo', 'In Progress', 'Review', 'Completed']);
export const TASK_PRIORITIES = Object.freeze(['Low', 'Medium', 'High', 'Critical']);

export const EMP_TONE = { Active: 'success', 'On Leave': 'warning', Inactive: 'neutral' };
export const WORKLOAD_TONE = { Idle: 'neutral', Balanced: 'success', High: 'warning', Overloaded: 'error' };
export const WORKLOAD_BAR_TONE = { Balanced: 'success', High: 'warning', Overloaded: 'error' };
export const PROJECT_TONE = Object.freeze({ Active: 'info', Planning: 'neutral', 'On Hold': 'warning', Completed: 'success', Cancelled: 'error' });
export const PRIORITY_TONE = Object.freeze({ Critical: 'error', High: 'warning', Medium: 'info', Low: 'neutral' });

const checkDates = (draft) => {
	const dates = validateDateRange(draft.start_date, draft.due_date);
	return dates.ok ? { ok: true, field: '', error: '' } : { ok: false, field: 'due_date', error: dates.error };
};

export const isTaskOverdue = (task, todayIso) => Boolean(task && task.status !== 'Completed' && task.due_date && task.due_date < todayIso);
export const isProjectOverdue = (project, todayIso) => Boolean(project && project.status !== 'Completed' && project.status !== 'Cancelled' && project.due_date && project.due_date < todayIso);

export function computeProjectProgressTone(project, todayIso) {
	if (!project) return '';
	if (project.status === 'Cancelled' || isProjectOverdue(project, todayIso)) return 'error';
	if (project.status !== 'Completed' && (Number(project.overdue_tasks_count) > 0 || project.status === 'On Hold')) return 'warning';
	return 'success';
}

export function computeProjectDelayRisk(project, todayIso) {
	if (!project || project.status === 'Completed' || project.status === 'Cancelled') return 'closed';
	if (isProjectOverdue(project, todayIso)) return 'overdue';
	return (Number(project.overdue_tasks_count) > 0 || project.status === 'On Hold') ? 'at_risk' : 'on_track';
}

export function validateDateRange(startDate = '', dueDate = '') {
	const start = String(startDate || '').trim(), due = String(dueDate || '').trim();
	return (start && due && due < start) ? { ok: false, error: 'due_before_start' } : { ok: true, error: '' };
}

export function validateProjectDraft(draft = {}, customers = [], employees = []) {
	const cusId = String(draft.customer_id || '').trim();
	if (cusId && !liveIdSet(customers).has(cusId)) return { ok: false, field: 'customer_id', error: 'customer_missing' };
	const mgrId = String(draft.manager_id || '').trim();
	if (mgrId && !liveIdSet(employees).has(mgrId)) return { ok: false, field: 'manager_id', error: 'manager_missing' };
	if (draft.budget !== '' && draft.budget != null) {
		const b = Number(draft.budget);
		if (!Number.isFinite(b) || b < 0) return { ok: false, field: 'budget', error: 'budget_negative' };
	}
	return checkDates(draft);
}

export function validateTaskDraft(draft = {}, projects = [], employees = []) {
	const prjId = String(draft.project_id || '').trim();
	if (prjId && !liveIdSet(projects).has(prjId)) return { ok: false, field: 'project_id', error: 'project_missing' };
	const empId = draft.assignee_id == null ? '' : String(draft.assignee_id).trim();
	if (empId && !liveIdSet(employees).has(empId)) return { ok: false, field: 'assignee_id', error: 'assignee_missing' };
	return checkDates(draft);
}

export function resolveTaskCompletedAt(nextStatus, previousCompletedAt = null, todayIso = defaultTodayIso()) {
	if (nextStatus !== 'Completed') return null;
	return (previousCompletedAt == null ? '' : String(previousCompletedAt).trim()) || todayIso;
}

export function buildProjectTeamRoster(project, employees = [], tasks = []) {
	if (!project?.id || isTempId(project.id)) return [];
	const stats = new Map();
	for (const tsk of liveRecords(tasks)) {
		if (tsk.project_id !== project.id || !tsk.assignee_id) continue;
		const e = stats.get(tsk.assignee_id) || { total: 0, active: 0, completed: 0 };
		e.total++; tsk.status === 'Completed' ? e.completed++ : e.active++;
		stats.set(tsk.assignee_id, e);
	}
	const roster = [];
	for (const emp of liveRecords(employees)) {
		const s = stats.get(emp.id) || { total: 0, active: 0, completed: 0 };
		const is_project_manager = emp.id === project.manager_id;
		if (!is_project_manager && !s.active) continue;
		const active_tasks_count = Number(emp.active_tasks_count) || 0;
		const workload_level = emp.workload_level || computeWorkloadLevel(active_tasks_count);
		roster.push({
			id: emp.id, full_name: emp.full_name || '', position: emp.position || '', department: emp.department || '',
			status: emp.status || 'Active', status_tone: EMP_TONE[emp.status] || 'neutral',
			is_project_manager, is_contributor_only: !is_project_manager,
			project_tasks_count: s.total, project_active_tasks_count: s.active, project_completed_tasks_count: s.completed,
			active_tasks_count, completed_tasks_count: Number(emp.completed_tasks_count) || 0,
			overdue_tasks_count: Number(emp.overdue_tasks_count) || 0, projects_count: Number(emp.projects_count) || 0,
			workload_level, workload_tone: WORKLOAD_TONE[workload_level] || 'neutral', workload_bar_tone: WORKLOAD_BAR_TONE[workload_level] || ''
		});
	}
	return roster.sort((a, b) => (Number(b.is_project_manager) - Number(a.is_project_manager)) || (b.project_active_tasks_count - a.project_active_tasks_count) || String(a.full_name).localeCompare(String(b.full_name)));
}

export function computeWorkloadLevel(activeTasksCount) {
	const count = Math.max(0, Math.trunc(Number(activeTasksCount) || 0));
	return count === 0 ? 'Idle' : (count <= 3 ? 'Balanced' : (count <= 6 ? 'High' : 'Overloaded'));
}

export function calculateProjectProgress(tasks = []) {
	const tasks_count = tasks.length;
	const completed_tasks_count = tasks.filter((t) => t?.status === 'Completed').length;
	const overdue_tasks_count = tasks.filter((t) => t && t.status !== 'Completed' && t.is_overdue).length;
	return { tasks_count, completed_tasks_count, overdue_tasks_count, progress: tasks_count ? Math.round((completed_tasks_count / tasks_count) * 100) : 0 };
}

export function findEmployeeProjectIds(employeeId, projects = [], tasks = []) {
	if (!employeeId || isTempId(employeeId)) return [];
	const projSet = new Set();
	for (const prj of liveRecords(projects)) if (prj.manager_id === employeeId) projSet.add(prj.id);
	for (const tsk of liveRecords(tasks)) if (tsk.assignee_id === employeeId && tsk.project_id && !isTempId(tsk.project_id)) projSet.add(tsk.project_id);
	return Array.from(projSet);
}

export function calculateEmployeeWorkload(employeeId, assignedTasks = [], projects = []) {
	const ownTasks = (assignedTasks || []).filter((t) => t && (t.assignee_id === undefined || t.assignee_id === employeeId));
	const active_tasks_count = ownTasks.filter((t) => t.status !== 'Completed').length;
	const completed_tasks_count = ownTasks.filter((t) => t.status === 'Completed').length;
	const overdue_tasks_count = ownTasks.filter((t) => t.status !== 'Completed' && t.is_overdue).length;
	const tasksWithAssignee = ownTasks.map((t) => (t.assignee_id === undefined ? { ...t, assignee_id: employeeId } : t));
	return { projects_count: findEmployeeProjectIds(employeeId, projects, tasksWithAssignee).length, active_tasks_count, completed_tasks_count, overdue_tasks_count, workload_level: computeWorkloadLevel(active_tasks_count) };
}

export function validateEmployeeHierarchy(employees = [], employeeId = '', managerId = null) {
	const empId = String(employeeId || '').trim(), mgrId = managerId == null ? '' : String(managerId).trim();
	if (!mgrId) return { ok: true, error: '' };
	if (empId && mgrId === empId) return { ok: false, error: 'manager_self' };
	const byId = new Map(liveRecords(employees).map((emp) => [String(emp.id), emp]));
	if (!byId.has(mgrId)) return { ok: false, error: 'manager_missing' };
	if (empId) {
		const visited = new Set([empId]);
		for (let curId = mgrId; curId;) {
			if (curId === empId) return { ok: false, error: 'manager_cycle' };
			if (visited.has(curId)) break;
			visited.add(curId);
			const cur = byId.get(curId);
			curId = cur?.manager_id != null ? String(cur.manager_id).trim() : '';
		}
	}
	return { ok: true, error: '' };
}

export function reconcileDeliveryRollups({ employees = [], projects = [], tasks = [] } = {}, todayIso = defaultTodayIso()) {
	const taskPatches = [], projectPatches = [], employeePatches = [];
	const push = (map, key, val) => { const arr = map.get(key) || []; arr.push(val); map.set(key, arr); };
	const tasksByProject = new Map(), tasksByAssignee = new Map();
	for (const tsk of liveRecords(tasks)) {
		const is_overdue = isTaskOverdue(tsk, todayIso);
		if (tsk.is_overdue !== is_overdue) taskPatches.push({ id: tsk.id, data: { is_overdue } });
		const effective = { ...tsk, is_overdue };
		push(tasksByProject, tsk.project_id, effective);
		if (tsk.assignee_id) push(tasksByAssignee, tsk.assignee_id, effective);
	}
	const cleanProjects = liveRecords(projects);
	for (const prj of cleanProjects) {
		const next = calculateProjectProgress(tasksByProject.get(prj.id) || []);
		if (hasChanged(prj, next)) projectPatches.push({ id: prj.id, data: next });
	}
	for (const emp of liveRecords(employees)) {
		const next = calculateEmployeeWorkload(emp.id, tasksByAssignee.get(emp.id) || [], cleanProjects);
		if (hasChanged(emp, next)) employeePatches.push({ id: emp.id, data: next });
	}
	return { taskPatches, projectPatches, employeePatches };
}
