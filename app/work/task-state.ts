import type { Task } from '../operations'

export function taskState({ workflow, deadline }: Pick<Task, 'workflow' | 'deadline'>, now: number) {
  if (workflow === 'выполнена') return 'выполнена'
  if (typeof deadline === 'number' && deadline < now) return 'просрочена'
  return workflow === 'новая' ? 'новая' : 'в работе'
}