import type { Task } from '../operations'
import type { Person } from '../people'

export type TaskActor = Pick<Person, 'id' | 'is_superadmin'>

export function taskState({ workflow, deadline }: Pick<Task, 'workflow' | 'deadline'>, now: number) {
  if (workflow === 'выполнена') return 'выполнена'
  if (typeof deadline === 'number' && deadline < now) return 'просрочена'
  return workflow === 'новая' ? 'новая' : 'в работе'
}

export function canAcceptTask(task: Pick<Task, 'workflow' | 'initiative' | 'claimed' | 'assigned_to' | 'department_id'>, user: TaskActor, departmentId?: number | null) {
  if (task.workflow !== 'новая') return false
  if (user.is_superadmin && !task.initiative) return true
  return task.claimed ? task.assigned_to === user.id : task.department_id != null && task.department_id === departmentId
}
