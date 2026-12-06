import type { Task } from '../operations'

export function taskState({ workflow, deadline }: Pick<Task, 'workflow' | 'deadline'>, now: number) {
  if (workflow === 'выполнена') return 'выполнена'
  if (typeof deadline === 'number' && deadline < now) return 'просрочена'
  return workflow === 'новая' ? 'новая' : 'в работе'
}

export function canAcceptTask(task: Pick<Task, 'workflow' | 'claimed' | 'assigned_to' | 'department_id'>, userId: number, departmentId?: number | null) {
  return task.workflow === 'новая' && (task.claimed ? task.assigned_to === userId : task.department_id != null && task.department_id === departmentId)
}
