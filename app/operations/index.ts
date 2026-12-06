import { maxPhotos, maxVideos } from '../components/MediaAttachments/limits'
import db from '../db'
import { canAcceptTask } from '../work/task-state'
import { eraseTaskMedia } from '../db/media-retention'
import { mediaKinds, responseMediaKinds, webp, type TaskMedia } from './media'
import { canAssignTask, canCreateTaskFor, getDepartment, getPerson, type Person } from '../people'
import { parseDeadline, timeZoneOffsets } from '../dates'
import { checklistDay, getQuietHours, isClockTime } from './quiet-hours'

type ChecklistItem = { text: string; checked: boolean }
export type Task = {
  template_id?: number | null
  checklist?: ChecklistItem[]
  reminder_hours: number | null
  client_id: string | null
  initiative: number
  deleted: number
  deletion_requested: number
  id: number
  title: string
  description: string
  deadline: number | string
  status: string
  workflow: string
  priority: string
  assigned_to: number
  created_by: number
  department_id: number | null
  claimed: number
  version: number
  require_comment: number
  require_photo: number
  require_review: number
  shift_id: number | null
}
type StoredTask = Omit<Task, 'checklist'> & { checklist_items: string | null }
type StoredTemplate = { weekdays: number; id: number; title: string; items: string; time: string; department_id: number | null; assigned_to: number; created_by: number; require_review: number; active: number; claimed: number | null; version: number }
const taskChecklist = (task: StoredTask) => task.checklist_items ? JSON.parse(task.checklist_items) as ChecklistItem[] : undefined
function templateItems(template: StoredTemplate): string[] {
  return template.claimed === null ? template.items.split('\n').map(item => item.trim()).filter(Boolean) : JSON.parse(template.items) as string[]
}

export type Operation = { id: string; kind: string; [key: string]: unknown }
export class WorkError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}
function fail(message: string, status = 400): never { throw new WorkError(message, status) }
const text = (value: unknown, max = 4000) => typeof value === 'string' ? value.trim().slice(0, max) : ''
const number = (value: unknown) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0
function checklistItems(value: unknown) {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split('\n').filter(item => item.trim()) : []
  if (raw.length > 30) fail('Максимум 30 пунктов')
  const items = raw.map(item => typeof item === 'string' ? item.trim() : '')
  if (items.some(item => !item || item.length > 4000)) fail('Укажите текст каждого пункта длиной до 4000 символов')
  return items
}
function templateFields(input: Operation, previousDays = 127) {
  const weekdays = input.weekdays ?? previousDays
  if (typeof weekdays !== 'number' || !Number.isInteger(weekdays) || weekdays < 1 || weekdays > 127) fail('Выберите хотя бы один день недели')
  const title = text(input.title, 200), time = text(input.time)
  const items = checklistItems(input.items)
  if (!title || !items.length || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail('Укажите название, пункты чек-листа и время')
  return { title, time, weekdays, items: JSON.stringify(items) }
}

export const isManager = (user: Person) => Boolean(user.is_superadmin || db.prepare('SELECT id FROM users WHERE manager_id = ? AND is_active = 1').get(user.id))
function canPublishNotice(user: Person) {
  return Boolean(user.is_superadmin || db.prepare('SELECT id FROM departments WHERE id = ? AND can_publish_notices = 1').get(getDepartment(user)?.id ?? null))
}
function canOfferHandover(user: Person, target: Person, departmentId = getDepartment(user)?.id, targetDepartment = getDepartment(target)?.id) {
  return Boolean(target.is_active && user.id !== target.id && (user.is_superadmin || target.manager_id === user.id || user.manager_id !== null && target.manager_id === user.manager_id || departmentId !== undefined && departmentId === targetDepartment))
}
function canDelegateFreely(departmentId: number | undefined) {
  return Boolean(departmentId && db.prepare('SELECT id FROM departments WHERE id = ? AND can_delegate_freely = 1').get(departmentId))
}
const noticeAudience = `(
  NOT EXISTS (SELECT 1 FROM update_departments WHERE update_id = u.id)
  OR EXISTS (SELECT 1 FROM update_departments WHERE update_id = u.id AND department_id = @department)
)`
const visibleNotice = `(u.created_by = @user OR @superadmin = 1 OR ${noticeAudience})`
const noticeViewer = (user: Person) => ({ user: user.id, superadmin: user.is_superadmin, department: getDepartment(user)?.id ?? null })

export function readNotices(user: Person, limit = -1) {
  const rows = db.prepare(`SELECT u.*,
    (${noticeAudience}) AS can_ack,
    EXISTS(SELECT 1 FROM acknowledgements a WHERE a.update_id = u.id AND a.user_id = @user) AS acknowledged,
    (SELECT COUNT(*) FROM acknowledgements a WHERE a.update_id = u.id) AS read_count,
    (SELECT json_group_array(department_id ORDER BY department_id) FROM update_departments WHERE update_id = u.id) AS audience
    FROM updates u WHERE u.deleted = 0 AND ${visibleNotice} ORDER BY u.id DESC LIMIT @limit`).all({ ...noticeViewer(user), limit }) as {
      id: number; title: string; content: string; category: string; created_by: number | null; version: number
      can_ack: number; acknowledged: number; read_count: number; audience: string
    }[]
  return rows.map(({ audience, ...notice }) => ({ ...notice, department_ids: JSON.parse(audience) as number[], can_edit: Boolean(user.is_superadmin || notice.created_by === user.id) }))
}

function publishDepartments(value: unknown): number[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || !value.length) fail('Выберите хотя бы один отдел')
  const ids = [...new Set(value.map(id => typeof id === 'string' || typeof id === 'number' ? number(id) : 0))]
  const lookup = db.prepare('SELECT id FROM departments WHERE id = ?')
  if (ids.some(id => !id || !lookup.get(id))) fail('Выберите существующие отделы')
  return ids
}

export const departmentMembers = (id: number) => (db.prepare('SELECT id FROM users WHERE is_active = 1').all() as { id: number }[]).map(row => getPerson(row.id)!).filter(person => getDepartment(person)?.id === id)
export const managesDepartment = (user: Person, id: number) => Boolean(db.prepare('SELECT id FROM departments WHERE id = ?').get(id) && (user.is_superadmin || user.is_admin && getDepartment(user)?.id === id))
export function canSeeTask(user: Person, task: Task) {
  if (task.deleted) return false
  if (task.initiative) return task.created_by === user.id
  return Boolean(user.is_superadmin || task.assigned_to === user.id || task.created_by === user.id || canAssignTask(user, task.assigned_to) || task.department_id && getDepartment(user)?.id === task.department_id)
}
export function isOverdue(task: { deadline: number | string; status: string }, now = Date.now()) {
  return task.status !== 'выполнена' && typeof task.deadline === 'number' && task.deadline < now
}
export function displayStatus<T extends { deadline: number | string; status: string }>(task: T): T {
  return { ...task, status: isOverdue(task) ? 'просрочена' : task.status === 'просрочена' ? 'новая' : task.status }
}
export function notify(userId: number, message: string, dedupe: string | null = null) {
  db.prepare('INSERT OR IGNORE INTO notifications (user_id, message, created_at, dedupe) VALUES (?, ?, ?, ?)').run(userId, message, Date.now(), dedupe)
}
function audit(taskId: number, actorId: number, action: string, comment = '', photo: Buffer | null = null, mime: string | null = null) {
  return db.prepare('INSERT INTO task_events (task_id, actor_id, action, comment, photo, mime, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(taskId, actorId, action, comment, photo, mime, Date.now()).lastInsertRowid
}
function recipient(user: Person, input: Operation) {
  const department = number(input.department)
  const employee = number(input.employee)
  if (department) {
    if (!managesDepartment(user, department)) fail('Нет права назначать задачи этому отделу', 403)
    const members = departmentMembers(department)
    if (!members.length) fail('В отделе нет активных сотрудников')
    if (employee) {
      if (!members.some(person => person.id === employee) || !canAssignTask(user, employee)) fail('Выбранный сотрудник недоступен в этом отделе', 403)
      return { employee, department, claimed: 1 }
    }
    return { employee: members[0].id, department, claimed: 0 }
  }
  const target = getPerson(employee)
  if (!target || !(input.kind === 'create' ? canCreateTaskFor(user, target) : canAssignTask(user, employee))) fail('Нет права назначать задачи этому сотруднику', 403)
  return { employee, department: null, claimed: 1 }
}
function reminderHours(value: unknown) {
  if (value === undefined || value === 'previous-day' || value === null) return null
  const hours = Number(value)
  if (!Number.isInteger(hours) || hours < 0 || hours > 8760) fail('Укажите время подготовки от 0 до 8760 часов')
  return hours
}

function saveMedia(taskId: number, files: TaskMedia[], eventId: number | bigint | null = null) {
  if (!files.length) return
  const existing = db.prepare(`SELECT mime FROM task_media WHERE task_id = @task AND event_id IS @event
    UNION ALL SELECT mime FROM task_events WHERE task_id = @task AND photo IS NOT NULL
    AND ((@event IS NULL AND action = 'Задача создана') OR id = @event)`).all({ task: taskId, event: eventId }) as { mime: string }[]
  const all = [...existing, ...files]
  if (all.filter(file => file.mime.startsWith('image/')).length > maxPhotos || all.filter(file => file.mime === 'video/webm').length > maxVideos) fail('Можно прикрепить до трёх фото и одного видео')
  const insert = db.prepare('INSERT INTO task_media (task_id, event_id, mime, bytes) VALUES (?, ?, ?, ?)')
  for (const file of files) insert.run(taskId, eventId, file.mime, file.bytes)
}

function addTask(user: Person, input: Operation, offset: number, media: TaskMedia[]) {
  const initiative = input.kind === 'initiative'
  const target = initiative ? { employee: user.id, department: null, claimed: 1 } : recipient(user, input)
  const title = text(input.title, 200)
  const description = text(input.description)
  const deadline = parseDeadline(text(input.deadline), offset)
  const items = checklistItems(input.items)
  if (!description && !items.length) fail('Добавьте описание или хотя бы один пункт')
  if (!title || deadline === null) fail('Заполните название и корректный срок')
  const shiftId = number(input.shift) || null
  if (shiftId && !db.prepare('SELECT id FROM shifts WHERE id = ? AND closed_at IS NULL AND (created_by = ? OR owner_id = ? OR ? = 1)').get(shiftId, user.id, user.id, user.is_superadmin)) fail('Смена недоступна')
  const priority = ['низкий', 'средний', 'высокий'].includes(String(input.priority)) ? String(input.priority) : 'средний'
  const { photo, mime } = attachment(input.photo)
  const result = db.prepare(`INSERT INTO tasks (title, description, deadline, status, priority, assigned_to, created_by, department_id, claimed, require_comment, require_photo, require_review, shift_id) VALUES (?, ?, ?, 'новая', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(title, description, deadline, priority, target.employee, user.id, target.department, target.claimed, input.require_comment ? 1 : 0, input.require_photo ? 1 : 0, initiative ? 0 : input.require_review ? 1 : 0, initiative ? null : shiftId)
  db.prepare('UPDATE tasks SET reminder_hours = ? WHERE id = ?').run(reminderHours(input.reminder_hours), result.lastInsertRowid)
  if (initiative) db.prepare('UPDATE tasks SET initiative = 1 WHERE id = ?').run(result.lastInsertRowid)
  db.prepare('UPDATE tasks SET client_id = ?, checklist_items = ? WHERE id = ?').run(input.id, items.length ? JSON.stringify(items.map(text => ({ text, checked: false }))) : null, result.lastInsertRowid)
  audit(Number(result.lastInsertRowid), user.id, 'Задача создана', '', photo, mime)
  saveMedia(Number(result.lastInsertRowid), media)
  for (const id of new Set([user.id, ...(target.department ? departmentMembers(target.department).map(person => person.id) : [target.employee])])) notify(id, `Новая задача: ${title}`)
}
function attachment(value: unknown) {
  if (!value) return { photo: null, mime: null }
  const match = typeof value === 'string' && /^data:image\/webp;base64,([A-Za-z0-9+/]+=*)$/.exec(value)
  if (!match) return fail('Требуется сжатая фотография WebP')
  const photo = Buffer.from(match[1], 'base64')
  if (photo.length > 384 * 1024 || !webp(photo)) fail('Недопустимый файл WebP')
  return { photo, mime: 'image/webp' }
}
export function applyOperation(user: Person, input: Operation, media: TaskMedia[] = []) {
  if (!user.is_active) fail('Пользователь отключён', 403)
  if (!/^[\w-]{16,80}$/.test(input.id)) fail('Некорректный идентификатор операции')
  db.transaction(() => {
    if (db.prepare('SELECT id FROM operations WHERE id = ? AND user_id = ?').get(input.id, user.id)) return
    user = getPerson(user.id)!
    if (!user?.is_active) fail('Доступ изменён', 403)
    if (media.length && !mediaKinds.includes(input.kind)) fail('Вложения недоступны для этого действия')
    if (input.photo && !['create', 'initiative', ...responseMediaKinds].includes(input.kind)) fail('Фотография недоступна для этого действия')
    let privateAction = input.kind === 'initiative'
    let noticeId: number | undefined
    const savedOffset = getQuietHours().timezone_offset
    const rawOffset = input.timeZoneOffset
    const offset = rawOffset === undefined ? savedOffset : typeof rawOffset === 'string' && /^-?\d+$/.test(rawOffset) ? Number(rawOffset) : rawOffset
    if (typeof offset !== 'number' || !timeZoneOffsets.includes(offset)) fail('Выберите часовой пояс')
    if (input.kind === 'create' || input.kind === 'initiative') addTask(user, input, offset, media)
    else if (input.kind === 'superadmin') {
      if (!user.is_superadmin) fail('Назначать главных администраторов может только главный администратор', 403)
      const target = getPerson(number(input.person))
      if (!target?.is_active) fail('Пользователь недоступен')
      if (target.is_superadmin !== Number(input.previous)) fail('Права уже изменены. Обновите данные.', 409)
      const enabled = input.enabled === true
      if (!enabled && target.is_superadmin && (db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_superadmin = 1 AND is_active = 1').get() as { n: number }).n <= 1) fail('Нельзя снять права последнего главного администратора')
      db.prepare('UPDATE users SET is_superadmin = ? WHERE id = ?').run(Number(enabled), target.id)
      for (const id of new Set([target.id, user.id, ...(db.prepare('SELECT id FROM users WHERE is_superadmin = 1 AND is_active = 1').all() as { id: number }[]).map(person => person.id)])) notify(id, `${user.name}: ${enabled ? 'назначен главным администратором' : 'сняты права главного администратора'} — ${target.name}`)
    } else if (input.kind === 'departmentPublishing' || input.kind === 'departmentDelegation' || input.kind === 'departmentTaskIntake' || input.kind === 'departmentAssignment') {
      if (!user.is_superadmin) fail('Настраивать права отделов может только главный администратор', 403)
      if (typeof input.enabled !== 'boolean') fail('Укажите, включено ли право отдела')
      const settings = { departmentPublishing: 'can_publish_notices', departmentDelegation: 'can_delegate_freely', departmentTaskIntake: 'accepts_tasks_from_anyone', departmentAssignment: 'can_assign_within' }
      const setting = settings[input.kind]
      const result = db.prepare(`UPDATE departments SET ${setting} = ? WHERE id = ?`).run(Number(input.enabled), number(input.department))
      if (!result.changes) fail('Отдел не найден', 404)
    } else if (input.kind === 'quietHours') {
      if (!user.is_superadmin) fail('Настройки организации доступны только главному администратору', 403)
      if (typeof input.enabled !== 'boolean' || !isClockTime(input.start) || !isClockTime(input.end) || input.enabled && input.start === input.end) fail('Укажите разное время начала и окончания тихих часов')
      db.prepare('UPDATE organization_settings SET quiet_enabled = ?, quiet_start = ?, quiet_end = ?, timezone_offset = ? WHERE id = 1').run(Number(input.enabled), input.start, input.end, offset)
    } else if (input.kind === 'publish' || input.kind === 'editNotice' || input.kind === 'deleteNotice') {
      const title = text(input.title, 200), content = text(input.content), category = text(input.category)
      if (input.kind === 'publish') {
        if (!canPublishNotice(user)) fail('У вашего отдела нет права публиковать объявления', 403)
        if (!title || !content || !['объявление', 'срочное', 'инструкция'].includes(category)) fail('Заполните объявление')
        const departments = publishDepartments(input.departmentIds)
        const result = db.prepare('INSERT INTO updates (title, content, category, created_by) VALUES (?, ?, ?, ?)').run(title, content, category, user.id)
        noticeId = Number(result.lastInsertRowid)
        const link = db.prepare('INSERT INTO update_departments VALUES (?, ?)')
        for (const department of departments) link.run(result.lastInsertRowid, department)
        const recipients = departments.length ? new Set(departments.flatMap(id => departmentMembers(id).map(person => person.id))) : new Set((db.prepare('SELECT id FROM users WHERE is_active = 1').all() as { id: number }[]).map(person => person.id))
        for (const recipient of recipients) notify(recipient, `Объявление: ${title}`)
      } else {
        const notice = db.prepare(`SELECT u.id, u.created_by, u.version FROM updates u WHERE u.id = @id AND u.deleted = 0 AND ${visibleNotice}`).get({ id: number(input.notice), ...noticeViewer(user) }) as { id: number; created_by: number | null; version: number } | undefined
        if (!notice) fail('Объявление не найдено', 404)
        if (!user.is_superadmin && notice.created_by !== user.id) fail('Нет права изменять или удалять это объявление', 403)
        if (input.version !== notice.version) fail('Объявление уже изменено. Откройте актуальную версию.', 409)
        noticeId = notice.id
        if (input.kind === 'deleteNotice') {
          db.prepare('UPDATE updates SET deleted = 1, version = version + 1 WHERE id = ?').run(notice.id)
        } else {
          if (!title || !content || !['объявление', 'срочное', 'инструкция'].includes(category)) fail('Заполните объявление')
          db.prepare('UPDATE updates SET title = ?, content = ?, category = ?, version = version + 1 WHERE id = ?').run(title, content, category, notice.id)
        }
      }
    } else if (input.kind === 'ack') {
      const notice = db.prepare(`SELECT u.id, u.title, u.created_by FROM updates u WHERE u.id = @id AND u.deleted = 0 AND ${noticeAudience}`).get({ id: number(input.notice), department: noticeViewer(user).department }) as { id: number; title: string; created_by: number | null } | undefined
      if (!notice) fail('Объявление не найдено', 404)
      noticeId = notice.id
      const changed = db.prepare('INSERT OR IGNORE INTO acknowledgements VALUES (?, ?, ?)').run(notice.id, user.id, Date.now())
      if (changed.changes && notice.created_by) notify(notice.created_by, `${user.name} ознакомился: ${notice.title}`)
    } else if (input.kind === 'read') {
      db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND id <= ?').run(Date.now(), user.id, number(input.notification))
    } else if (input.kind === 'shift') {
      const owner = number(input.employee)
      const start = parseDeadline(text(input.start), offset), end = parseDeadline(text(input.end), offset)
      if (!canAssignTask(user, owner) || !text(input.title) || start === null || end === null || end <= start) fail('Проверьте ответственного и время смены')
      for (const id of new Set([user.id, owner])) notify(id, `Запланирована смена: ${text(input.title, 200)}`)
      db.prepare('INSERT INTO shifts (title, starts_at, ends_at, owner_id, department_id, created_by) VALUES (?, ?, ?, ?, ?, ?)').run(text(input.title, 200), start, end, owner, getDepartment(getPerson(owner)!)?.id ?? null, user.id)
    } else if (input.kind === 'closeShift') {
      const shift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(number(input.shift)) as { id: number; owner_id: number; created_by: number } | undefined
      if (!shift || !(user.is_superadmin || shift.owner_id === user.id || shift.created_by === user.id)) fail('Смена недоступна', 403)
      if (db.prepare("SELECT id FROM tasks WHERE deleted = 0 AND archived = 0 AND shift_id = ? AND status != 'выполнена' AND NOT EXISTS (SELECT 1 FROM handovers h WHERE h.task_id = tasks.id AND h.accepted_at IS NOT NULL AND h.to_id = tasks.assigned_to)").get(shift.id)) fail('Сначала завершите задачи или дождитесь принятия передачи')
      for (const id of new Set([shift.owner_id, shift.created_by])) notify(id, `${user.name}: смена №${shift.id} закрыта`)
      db.prepare('UPDATE shifts SET closed_at = ? WHERE id = ? AND closed_at IS NULL').run(Date.now(), shift.id)
    } else if (input.kind === 'template') {
      const target = recipient(user, input)
      const { title, time, items, weekdays } = templateFields(input)
      for (const id of new Set([user.id, ...(target.department ? departmentMembers(target.department).map(person => person.id) : [target.employee])])) notify(id, `Настроен чек-лист: ${title}`)
      db.prepare('INSERT INTO templates (title, items, department_id, assigned_to, created_by, time, require_review, claimed, weekdays) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(title, items, target.department, target.employee, user.id, time, input.require_review ? 1 : 0, target.claimed, weekdays)
    } else if (['toggleTemplate', 'editTemplate', 'deleteTemplate'].includes(input.kind)) {
      const template = db.prepare('SELECT * FROM templates WHERE id = ? AND deleted = 0').get(number(input.template)) as StoredTemplate | undefined
      if (!template || !(user.is_superadmin || template.created_by === user.id)) fail('Шаблон недоступен', 403)
      if (input.kind !== 'toggleTemplate' && (input.version ?? 0) !== template.version) fail('Чек-лист уже изменён. Откройте актуальную версию.', 409)
      const recipients = new Set([template.created_by, ...(template.department_id ? departmentMembers(template.department_id).map(person => person.id) : [template.assigned_to])])
      if (input.kind === 'deleteTemplate') {
        db.prepare('UPDATE templates SET deleted = 1, active = 0, version = version + 1 WHERE id = ?').run(template.id)
      } else if (input.kind === 'editTemplate') {
        const { title, time, items, weekdays } = templateFields(input, template.weekdays)
        db.prepare('UPDATE templates SET weekdays = ?, title = ?, items = ?, time = ?, require_review = ?, claimed = ?, version = version + 1 WHERE id = ?').run(weekdays, title, items, time, input.require_review ? 1 : 0, template.claimed ?? Number(!template.department_id), template.id)
        for (const id of recipients) notify(id, `Изменён чек-лист: ${title}`)
      } else {
        db.prepare('UPDATE templates SET active = 1 - active WHERE id = ?').run(template.id)
        for (const id of recipients) notify(id, `Изменено расписание чек-листа: ${template.title}`)
      }
    } else {
      const task = (input.taskOperation ? db.prepare('SELECT * FROM tasks WHERE deleted = 0 AND client_id = ? AND created_by = ?').get(text(input.taskOperation, 80), user.id) : db.prepare('SELECT * FROM tasks WHERE deleted = 0 AND id = ?').get(number(input.task))) as StoredTask | undefined
      if (!task || !canSeeTask(user, task) && !(input.kind === 'takeover' && db.prepare('SELECT id FROM handovers WHERE task_id = ? AND to_id = ? AND accepted_at IS NULL').get(task.id, user.id))) fail('Задача недоступна', 403)
      const owner = task.claimed && task.assigned_to === user.id
      if (input.kind === 'accept' && task.workflow !== 'новая') {
        if (owner && task.workflow === 'в работе') {
          db.prepare('INSERT INTO operations VALUES (?, ?)').run(input.id, user.id)
          return
        }
        fail(task.workflow === 'в работе' ? 'Задачу уже принял другой сотрудник' : 'Задача больше не ожидает принятия', 409)
      }
      if (task.version !== Number(input.version)) fail('Задача уже изменена. Обновите данные и повторите действие.', 409)
      privateAction = Boolean(task.initiative)
      const reviewer = user.id !== task.assigned_to && (user.is_superadmin || canAssignTask(user, task.assigned_to) || task.created_by === user.id)
      const comment = text(input.comment)
      const { photo, mime } = attachment(input.photo)
      let state = task.workflow
      let delegatedTo: number | undefined
      const editable = task.created_by === user.id
      if (input.kind === 'edit' || input.kind === 'delete') {
        if (!editable) fail('Изменить или удалить задачу может только её автор', 403)
        if (input.kind === 'delete') {
          const pending = db.prepare('SELECT to_id FROM handovers WHERE task_id = ? AND accepted_at IS NULL').get(task.id) as { to_id: number } | undefined
          if (pending) notify(pending.to_id, `Задача удалена, передача отменена: ${task.title}`)
          eraseTaskMedia(db, task.id)
          db.prepare('UPDATE tasks SET deleted = 1, deletion_requested = 0 WHERE id = ?').run(task.id)
          db.prepare('DELETE FROM handovers WHERE task_id = ? AND accepted_at IS NULL').run(task.id)
        } else {
          const deadline = parseDeadline(text(input.deadline), offset)
          const title = text(input.title, 200), description = text(input.description), priority = text(input.priority)
          if (!description && !taskChecklist(task)?.length) fail('Добавьте описание или хотя бы один пункт')
          if (!title || deadline === null || !['низкий', 'средний', 'высокий'].includes(priority)) fail('Проверьте название, срок и приоритет')
          saveMedia(task.id, media)
          if (input.reminder_hours !== undefined) db.prepare('UPDATE tasks SET reminder_hours = ? WHERE id = ?').run(reminderHours(input.reminder_hours), task.id)
          db.prepare('UPDATE tasks SET title = ?, description = ?, deadline = ?, priority = ? WHERE id = ?').run(title, description, deadline, priority, task.id)
        }
      } else if (input.kind === 'requestDelete') {
        if (!owner || task.initiative || editable || task.deletion_requested || !comment) fail('Укажите причину запроса на удаление своей задачи')
        db.prepare('UPDATE tasks SET deletion_requested = 1 WHERE id = ?').run(task.id)
      } else if (input.kind === 'denyDelete') {
        if (!editable || !task.deletion_requested || !comment) fail('Автор должен указать причину отказа', 403)
        db.prepare('UPDATE tasks SET deletion_requested = 0 WHERE id = ?').run(task.id)
      } else if (input.kind === 'accept') {
        if (!canAcceptTask(task, user.id, getDepartment(user)?.id)) fail(task.claimed ? 'Задача назначена другому сотруднику' : 'Задачу может принять сотрудник назначенного отдела', 403)
        db.prepare('UPDATE tasks SET assigned_to = ?, claimed = 1 WHERE id = ?').run(user.id, task.id)
        state = 'в работе'
      } else if (input.kind === 'reschedule') {
        if (!editable) fail('Нет права менять срок', 403)
        const deadline = parseDeadline(text(input.deadline), offset)
        if (deadline === null || !comment) fail('Укажите новый срок и причину изменения')
        db.prepare('UPDATE tasks SET deadline = ? WHERE id = ?').run(deadline, task.id)
      } else if (input.kind === 'checkItem') {
        if (!owner || !['в работе', 'проблема'].includes(state)) fail('Отмечать пункты может ответственный после принятия задачи', 403)
        const checklist = taskChecklist(task)
        const { index, checked } = input
        if (!checklist || typeof index !== 'number' || !Number.isInteger(index) || !checklist[index] || typeof checked !== 'boolean') fail('Укажите действительный пункт чек-листа')
        if (checklist[index].checked !== checked) {
          checklist[index].checked = checked
          db.prepare('UPDATE tasks SET checklist_items = ?, version = version + 1 WHERE id = ?').run(JSON.stringify(checklist), task.id)
          audit(task.id, user.id, checked ? 'Пункт отмечен' : 'Отметка снята', checklist[index].text)
        }
      } else if (input.kind === 'complete') {
        if (!owner || !['в работе', 'проблема'].includes(state)) fail('Сначала примите задачу в работу')
        if (taskChecklist(task)?.some(item => !item.checked)) fail('Отметьте все пункты чек-листа')
        if (task.require_comment && !comment) fail('Для завершения нужен комментарий')
        if (task.require_photo && !photo && !media.some(file => file.mime === 'image/webp')) fail('Для завершения нужна фотография')
        state = task.require_review ? 'на проверке' : 'выполнена'
      } else if (input.kind === 'problem') {
        if (task.checklist_items && state === 'новая') fail('Сначала примите чек-лист в работу')
        if (!owner || !['новая', 'в работе', 'проблема'].includes(state) || !comment) fail('Опишите проблему по своей незавершённой задаче')
        state = 'проблема'
      } else if (input.kind === 'approve' || input.kind === 'reject') {
        if (!reviewer || state !== 'на проверке') fail('Нет права проверять этот результат', 403)
        if (input.kind === 'reject' && !comment) fail('Укажите, что нужно исправить')
        state = input.kind === 'approve' ? 'выполнена' : 'в работе'
      } else if (input.kind === 'delegate') {
        const departmentId = getDepartment(user)?.id
        const to = getPerson(number(input.employee))
        if (!owner || task.initiative || state === 'выполнена') fail('Передать можно только свою незавершённую задачу', 403)
        if (!canDelegateFreely(departmentId)) fail('В вашем отделе свободная делегация не включена', 403)
        if (!to?.is_active || to.id === user.id || getDepartment(to)?.id !== departmentId) fail('Выберите другого активного сотрудника своего отдела', 403)
        if (!comment) fail('Опишите, что осталось сделать')
        if (db.prepare('SELECT id FROM handovers WHERE task_id = ? AND accepted_at IS NULL').get(task.id)) fail('Передача уже ожидает принятия')
        const now = Date.now()
        db.prepare('INSERT INTO handovers (task_id, from_id, to_id, note, created_at, accepted_at) VALUES (?, ?, ?, ?, ?, ?)').run(task.id, user.id, to.id, comment, now, now)
        db.prepare('UPDATE tasks SET assigned_to = ? WHERE id = ?').run(to.id, task.id)
        delegatedTo = to.id
      } else if (input.kind === 'handover') {
        if (task.initiative) fail('Инициатива остаётся личной задачей')
        const to = getPerson(number(input.employee))
        if (!owner || state === 'выполнена' || !to?.is_active || to.id === user.id || !comment) fail('Выберите принимающего сотрудника и опишите остаток работы')
        if (!canOfferHandover(user, to)) fail('Передача доступна только внутри команды', 403)
        if (db.prepare('SELECT id FROM handovers WHERE task_id = ? AND accepted_at IS NULL').get(task.id)) fail('Передача уже ожидает принятия')
        db.prepare('INSERT INTO handovers (task_id, from_id, to_id, note, created_at) VALUES (?, ?, ?, ?, ?)').run(task.id, user.id, to.id, comment, Date.now())
        notify(to.id, `Примите передачу: ${task.title}`)
      } else if (input.kind === 'takeover') {
        const handover = db.prepare('SELECT * FROM handovers WHERE task_id = ? AND to_id = ? AND accepted_at IS NULL').get(task.id, user.id) as { id: number; from_id: number } | undefined
        if (!handover || task.assigned_to !== handover.from_id || state === 'выполнена') fail('Передача уже недоступна')
        db.prepare('UPDATE handovers SET accepted_at = ? WHERE id = ?').run(Date.now(), handover.id)
        db.prepare('UPDATE tasks SET assigned_to = ?, claimed = 1 WHERE id = ?').run(user.id, task.id)
      } else if (input.kind === 'cancelHandover') {
        if (!owner) fail('Только ответственный может отменить передачу', 403)
        const pending = db.prepare('SELECT to_id FROM handovers WHERE task_id = ? AND accepted_at IS NULL').get(task.id) as { to_id: number } | undefined
        if (pending) notify(pending.to_id, `Передача отменена: ${task.title}`)
        db.prepare('DELETE FROM handovers WHERE task_id = ? AND accepted_at IS NULL').run(task.id)
      } else fail('Неизвестное действие')
      if (input.kind !== 'checkItem') {
        db.prepare('UPDATE tasks SET workflow = ?, status = ?, version = version + 1 WHERE id = ?').run(state, state === 'выполнена' ? state : state === 'новая' ? state : 'в работе', task.id)
        const labels: Record<string, string> = { edit: 'Задача изменена', delete: 'Задача удалена', requestDelete: 'Запрошено удаление', denyDelete: 'В удалении отказано', reschedule: 'Срок изменён', accept: 'Принята в работу', complete: 'Результат отправлен', problem: 'Сообщение о проблеме', approve: 'Результат подтверждён', reject: 'Возвращена на доработку', handover: 'Передача предложена', delegate: 'Ответственность передана', takeover: 'Ответственность принята', cancelHandover: 'Передача отменена' }
        const eventId = audit(task.id, user.id, labels[input.kind], comment, photo, mime)
        if (responseMediaKinds.includes(input.kind)) saveMedia(task.id, media, eventId)
        const interested = task.initiative ? [user.id] : [user.id, task.created_by, delegatedTo ?? task.assigned_to, ...(task.department_id && !task.claimed ? departmentMembers(task.department_id).map(person => person.id) : [])]
        for (const id of new Set(interested)) notify(id, `${user.name}: ${labels[input.kind]} — ${task.title}${comment ? ` · ${comment}` : ''}`)      }
    }
    const details: Operation = { ...input, noticeId, private: privateAction }
    delete details.media
    delete details.photo
    db.prepare('INSERT INTO audit_log (user_id, kind, details, created_at) VALUES (?, ?, ?, ?)').run(user.id, input.kind, JSON.stringify(details), Date.now())
    db.prepare('INSERT INTO operations VALUES (?, ?)').run(input.id, user.id)
  }).immediate()
  if (input.kind === 'delete') db.pragma('wal_checkpoint(TRUNCATE)')
}

export function runRecurring(now = Date.now()) {
  db.transaction(() => {
    const settings = getQuietHours()
    const offset = settings.timezone_offset
    const { date, start } = checklistDay(settings, now)
    db.prepare(`UPDATE tasks SET archived = (substr(occurrence, 1, 10) != @date)
      WHERE template_id IS NOT NULL AND archived != (substr(occurrence, 1, 10) != @date)`).run({ date })
    const templates = db.prepare('SELECT * FROM templates WHERE active = 1 AND deleted = 0').all() as StoredTemplate[]
    const day = (new Date(date).getUTCDay() + 6) % 7
    for (const template of templates) {
      if (!(template.weekdays & (1 << day))) continue
      const actor = getPerson(template.created_by)
      if (!actor?.is_active || !(template.department_id ? managesDepartment(actor, template.department_id) : canAssignTask(actor, template.assigned_to))) continue
      const members = template.department_id ? departmentMembers(template.department_id) : [getPerson(template.assigned_to)!]
      if (!members.length) continue
      const claimed = template.claimed ?? Number(!template.department_id)
      if (claimed && (!canAssignTask(actor, template.assigned_to) || !members.some(person => person.id === template.assigned_to))) continue
      const items = templateItems(template)
      if (!items.length || db.prepare('SELECT id FROM tasks WHERE template_id = ? AND (occurrence = ? OR occurrence GLOB ?)').get(template.id, date, `${date}:*`)) continue
      const checklist = JSON.stringify(items.map(text => ({ text, checked: false })))
      const deadline = parseDeadline(`${date}T${template.time}`, offset)!
      const result = db.prepare(`INSERT OR IGNORE INTO tasks (title, description, deadline, status, priority, assigned_to, created_by, department_id, claimed, template_id, occurrence, require_review, checklist_items) VALUES (?, ?, ?, 'новая', 'средний', ?, ?, ?, ?, ?, ?, ?, ?)`).run(template.title, 'Чек-лист по расписанию', deadline < start ? deadline + 86400000 : deadline, claimed ? template.assigned_to : members[0].id, actor.id, template.department_id, claimed, template.id, date, template.require_review, checklist)
      if (result.changes) {
        audit(Number(result.lastInsertRowid), actor.id, 'Создана по расписанию чек-листа', template.title)
        const recipients = claimed ? [template.assigned_to] : members.map(person => person.id)
        for (const id of recipients) notify(id, `Чек-лист «${template.title}»`)
      }
    }
    const active = db.prepare("SELECT * FROM tasks WHERE deleted = 0 AND archived = 0 AND status != 'выполнена' AND typeof(deadline) = 'integer'").all() as Task[]
    for (const task of active) {
      const recipients = task.initiative ? [task.created_by] : [task.created_by, ...(task.department_id && !task.claimed ? departmentMembers(task.department_id).map(person => person.id) : [task.assigned_to])]
      for (const id of new Set(recipients)) {
        if (!getPerson(id)?.is_active) continue
        const deadline = Number(task.deadline)
        const start = task.reminder_hours === null ? Math.floor((deadline + offset * 60000) / 86400000) * 86400000 - 86400000 + 12 * 3600000 - offset * 60000 : deadline - task.reminder_hours * 3600000
        if (now < start) continue
        const slot = Math.floor((now - start) / (4 * 3600000))
        notify(id, `${deadline < now ? 'Просрочена задача' : 'Напоминание о сроке'}: ${task.title}`, `reminder:${task.id}:${deadline}:${id}:${task.reminder_hours ?? 'previous-day'}:${slot}`)
      }
    }
  }).immediate()
}

export function snapshot(user: Person, now = Date.now()) {
  const manager = isManager(user)
  const canPublish = canPublishNotice(user)
  const departmentId = getDepartment(user)?.id
  const notices = readNotices(user).map(notice => ({ ...notice, can_see_acknowledgements: manager || notice.can_edit }))
  const visibleNoticeIds = new Set(notices.map(notice => notice.id))
  const noticeIds = new Set(notices.filter(notice => notice.can_see_acknowledgements).map(notice => notice.id))
  const incoming = db.prepare('SELECT task_id FROM handovers WHERE to_id = ? AND accepted_at IS NULL').all(user.id) as { task_id: number }[]
  const tasks = (db.prepare('SELECT * FROM tasks WHERE archived = 0 ORDER BY id DESC').all() as StoredTask[]).filter(task => canSeeTask(user, task) || incoming.some(row => row.task_id === task.id)).map(row => {
    const { checklist_items, ...task } = row
    return { ...task, checklist: checklist_items ? taskChecklist(row) : undefined }
  })
  const ids = new Set(tasks.map(task => task.id))
  const taskPeople = new Set(tasks.flatMap(task => [task.created_by, task.assigned_to]))
  const people = (db.prepare('SELECT id FROM users WHERE is_active = 1').all() as { id: number }[]).flatMap(({ id }) => {
    const person = getPerson(id)!
    const department = getDepartment(person)
    const taskAssignable = canCreateTaskFor(user, person, department)
    const teammate = person.manager_id === user.manager_id && user.manager_id !== null || departmentId !== undefined && department?.id === departmentId
    if (!taskAssignable && id !== user.id && !teammate && !taskPeople.has(id)) return []
    return [{ id, name: person.name, is_superadmin: person.is_superadmin, handoverEligible: canOfferHandover(user, person, departmentId, department?.id), assignable: canAssignTask(user, id), taskAssignable, department: department?.id ?? null }]
  })
  const settings = getQuietHours()
  return {
    checklistResetAt: checklistDay(settings, now).next,
    timeZoneOffset: settings.timezone_offset,
    user: { ...user, manager, can_publish_notices: canPublish, can_delegate_freely: canDelegateFreely(departmentId) },
    noticeDepartments: canPublish ? db.prepare('SELECT id, name FROM departments ORDER BY name').all() as { id: number; name: string }[] : [],
    tasks,
    people,
    departments: (db.prepare('SELECT * FROM departments').all() as { id: number; name: string }[]).filter(department => user.is_superadmin || getDepartment(user)?.id === department.id).map(department => ({ ...department, assignable: managesDepartment(user, department.id) })),
    events: (db.prepare('SELECT e.id, e.task_id, e.actor_id, u.name, e.action, e.comment, e.photo IS NOT NULL AS has_photo, e.created_at FROM task_events e JOIN users u ON e.actor_id = u.id ORDER BY e.id DESC').all() as { task_id: number }[]).filter(event => ids.has(event.task_id)),
    media: (db.prepare('SELECT id, task_id, event_id, mime FROM task_media ORDER BY id').all() as { id: number; task_id: number; event_id: number | null; mime: string }[]).filter(file => ids.has(file.task_id)),
    notices,
    acknowledgements: noticeIds.size ? (db.prepare('SELECT a.update_id, u.name FROM acknowledgements a JOIN users u ON u.id = a.user_id').all() as { update_id: number; name: string }[]).filter(row => noticeIds.has(row.update_id)) : [],
    shifts: (db.prepare('SELECT * FROM shifts ORDER BY starts_at DESC').all() as { owner_id: number; created_by: number; department_id: number | null }[]).filter(shift => user.is_superadmin || shift.owner_id === user.id || shift.created_by === user.id || shift.department_id && shift.department_id === getDepartment(user)?.id),
    templates: (db.prepare('SELECT * FROM templates WHERE deleted = 0').all() as StoredTemplate[]).filter(template => user.is_superadmin || template.created_by === user.id).map(template => ({ ...template, items: templateItems(template) })),
    handovers: (db.prepare('SELECT h.*, f.name AS from_name, t.name AS to_name FROM handovers h JOIN users f ON f.id = h.from_id JOIN users t ON t.id = h.to_id ORDER BY h.id DESC').all() as { task_id: number }[]).filter(row => ids.has(row.task_id)),
    notifications: db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(user.id),
    activity: (db.prepare('SELECT a.id, a.user_id, a.kind, a.created_at, a.details, u.name FROM audit_log a JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 500').all() as { id: number; user_id: number; kind: string; created_at: number; name: string; details: string }[]).filter(event => {
      const details = JSON.parse(event.details)
      if (details.noticeId !== undefined && !visibleNoticeIds.has(details.noticeId)) return false
      return event.user_id === user.id || !details.private && (user.is_superadmin || canAssignTask(user, event.user_id))
    }).map(event => ({ id: event.id, user_id: event.user_id, kind: event.kind, created_at: event.created_at, name: event.name })),
    pushKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '',
    generatedAt: Date.now(),
  }
}
