import { defaultTimeZoneOffset, parseDeadline } from '../dates'
import { canAcceptTask, type TaskActor } from './task-state'
import type { Task } from '../operations'
import type { Pending } from './storage'

export function projectTasks(tasks: Task[], pending: Pending[], user: TaskActor, departmentId?: number | null, rejectedId?: string) {
  const userId = user.id
  const projected = tasks.map(task => ({ ...task }))
  for (const operation of pending.filter(item => item.userId === userId)) {
    if (rejectedId && operation.id === rejectedId) break
    const offset = typeof operation.timeZoneOffset === 'number' ? operation.timeZoneOffset : defaultTimeZoneOffset
    if (operation.kind === 'initiative' || operation.kind === 'create') {
      if (projected.some(task => task.client_id === operation.id)) continue
      projected.unshift({
        id: -Number.parseInt(operation.id.replace(/-/g, '').slice(0, 12), 16),
        reminder_hours: operation.reminder_hours === undefined || operation.reminder_hours === 'previous-day' ? null : Number(operation.reminder_hours),
        checklist: Array.isArray(operation.items) && operation.items.length ? operation.items.map(text => ({ text: String(text), checked: false })) : undefined,
        client_id: operation.id, initiative: Number(operation.kind === 'initiative'), deleted: 0, deletion_requested: 0,
        title: String(operation.title), description: String(operation.description),
        deadline: parseDeadline(operation.deadline, offset) ?? NaN, priority: String(operation.priority || 'средний'),
        assigned_to: operation.kind === 'initiative' ? userId : Number(operation.employee), created_by: userId,
        department_id: Number(operation.department) || null, claimed: Number(operation.kind === 'initiative' || !Number(operation.department) || Boolean(Number(operation.employee))),
        version: 0, status: 'новая', workflow: 'новая', shift_id: Number(operation.shift) || null,
        require_comment: Number(Boolean(operation.require_comment)), require_photo: Number(Boolean(operation.require_photo)),
        require_review: operation.kind === 'initiative' ? 0 : Number(Boolean(operation.require_review)),
      })
      continue
    }
    const task = projected.find(task => operation.taskOperation ? task.client_id === operation.taskOperation : task.id === operation.task)
    if (!task || task.version !== Number(operation.version)) continue
    if (operation.kind === 'checkItem') {
      const { index, checked } = operation
      if (typeof index !== 'number' || typeof checked !== 'boolean' || !task.checklist?.[index] || task.checklist[index].checked === checked) continue
      task.checklist = task.checklist.map((item, position) => position === index ? { ...item, checked } : item)
    }
    if (operation.kind === 'accept') {
      if (!canAcceptTask(task, user, departmentId)) continue
      task.workflow = 'в работе'
      task.claimed = 1
      task.assigned_to = userId
    }
    if (operation.kind === 'delegate') task.assigned_to = Number(operation.employee)
    if (operation.kind === 'complete') task.workflow = task.require_review ? 'на проверке' : 'выполнена'
    if (operation.kind === 'problem') task.workflow = 'проблема'
    if (operation.kind === 'approve') task.workflow = 'выполнена'
    if (operation.kind === 'reject') task.workflow = 'в работе'
    if (operation.kind === 'edit' && operation.reminder_hours !== undefined) task.reminder_hours = operation.reminder_hours === 'previous-day' ? null : Number(operation.reminder_hours)
    if (operation.kind === 'edit') { task.title = String(operation.title); task.description = String(operation.description); task.priority = String(operation.priority) }
    if (operation.kind === 'edit' || operation.kind === 'reschedule') task.deadline = parseDeadline(operation.deadline, offset) ?? task.deadline
    if (operation.kind === 'delete') task.deleted = 1
    if (operation.kind === 'requestDelete') task.deletion_requested = 1
    if (operation.kind === 'denyDelete') task.deletion_requested = 0
    task.version++
  }
  return projected.filter(task => !task.deleted)
}
