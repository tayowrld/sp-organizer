import { test, before, after } from 'node:test'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, symlinkSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import ts from 'typescript'
import { createECDH, randomBytes, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import https from 'node:https'
import Database from 'better-sqlite3'

const directory = mkdtempSync(join(tmpdir(), 'sp-planner-test-'))
process.env.DATA_DIR = join(directory, 'data')
let db, applyOperation, snapshot, runRecurring, isOverdue, getPerson, taskState, getQuietHours, pushLifetime, deliverNotifications
let manager, employee, colleague, stranger, department
const op = (actor, kind, input = {}) => applyOperation(actor, { id: randomUUID(), kind, ...input })
const task = id => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)
function create(extra = {}) {
  op(manager, 'create', { title: 'Проверка', description: 'Проверить результат', deadline: '2026-11-08T12:00', employee: employee.id, ...extra })
  return db.prepare('SELECT * FROM tasks ORDER BY id DESC LIMIT 1').get()
}
function change(actor, kind, id, extra = {}) { op(actor, kind, { task: id, version: task(id).version, ...extra }) }
before(() => {
  const program = ts.createProgram(['app/operations/index.ts', 'app/operations/push.ts', 'app/work/projection.ts', 'app/work/task-state.ts'], { outDir: join(directory, 'compiled'), module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, skipLibCheck: true, strict: true })
  assert.equal(ts.getPreEmitDiagnostics(program).length, 0)
  program.emit()
  symlinkSync(resolve('node_modules'), join(directory, 'node_modules'))
  db = require(join(directory, 'compiled/db/index.js')).default
  const operations = require(join(directory, 'compiled/operations/index.js'))
  applyOperation = operations.applyOperation
  snapshot = operations.snapshot
  runRecurring = operations.runRecurring
  isOverdue = operations.isOverdue
  taskState = require(join(directory, 'compiled/work/task-state.js')).taskState
  const quietHours = require(join(directory, 'compiled/operations/quiet-hours.js'))
  getQuietHours = quietHours.getQuietHours
  pushLifetime = quietHours.pushLifetime
  deliverNotifications = require(join(directory, 'compiled/operations/push.js')).deliverNotifications
  getPerson = require(join(directory, 'compiled/people/index.js')).getPerson
  department = Number(db.prepare("INSERT INTO departments (name) VALUES ('Зал')").run().lastInsertRowid)
  function person(name, parent, admin = 0, dept = null) {
    const result = db.prepare("INSERT INTO users (name, email, password_hash, role, manager_id, is_admin, department_id) VALUES (?, ?, 'hash', 'employee', ?, ?, ?)").run(name, `${name}@test.local`, parent, admin, dept)
    return getPerson(Number(result.lastInsertRowid))
  }
  manager = person('Руководитель', null, 1, department)
  db.prepare('UPDATE departments SET can_publish_notices = 1 WHERE id = ?').run(department)
  employee = person('Анна', manager.id)
  colleague = person('Борис', manager.id)
  stranger = person('Чужой', null)
})
after(() => { db?.close(); rmSync(directory, { recursive: true, force: true }) })

test('цветовой статус задачи учитывает срок и завершение', () => {
  const now = 1000
  for (const [workflow, deadline, expected] of [
    ['новая', 1000, 'новая'],
    ['в работе', 1001, 'в работе'],
    ['на проверке', 1001, 'в работе'],
    ['проблема', 1001, 'в работе'],
    ['новая', 999, 'просрочена'],
    ['в работе', 999, 'просрочена'],
    ['выполнена', 999, 'выполнена'],
    ['новая', 'уточнить', 'новая'],
  ]) assert.equal(taskState({ workflow, deadline }, now), expected, `${workflow}, ${deadline}`)
})

test('жизненный цикл требует подтверждений и отдельного проверяющего', () => {
  const item = create({ require_comment: true, require_photo: true, require_review: true })
  assert.throws(() => change(stranger, 'accept', item.id), /недоступна/)
  assert.throws(() => change(employee, 'complete', item.id), /Сначала/)
  change(employee, 'accept', item.id)
  assert.throws(() => change(employee, 'complete', item.id), /комментарий/)
  assert.throws(() => change(employee, 'complete', item.id, { comment: 'Готово' }), /фотография/)
  change(employee, 'problem', item.id, { comment: 'Нужна помощь' })
  const photo = 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoQABAAAgA0JaQAA3AA/vuUAAA='
  change(employee, 'complete', item.id, { comment: 'Готово', photo })
  assert.equal(task(item.id).workflow, 'на проверке')
  assert.throws(() => change(employee, 'approve', item.id), /Нет права/)
  assert.throws(() => change(manager, 'reject', item.id), /Укажите/)
  change(manager, 'reject', item.id, { comment: 'Переделать' })
  change(employee, 'complete', item.id, { comment: 'Исправлено', photo })
  change(manager, 'approve', item.id)
  assert.equal(task(item.id).status, 'выполнена')
  assert.equal(isOverdue(task(item.id), Date.now()), false)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM task_events WHERE task_id = ? AND photo IS NOT NULL').get(item.id).n, 2)
})

test('повтор отправки не дублирует событие, устаревшая версия не затирает изменения', () => {
  const item = create()
  const operation = { id: randomUUID(), kind: 'accept', task: item.id, version: 0 }
  applyOperation(employee, operation)
  applyOperation(employee, operation)
  applyOperation(employee, { ...operation, id: randomUUID() })
  assert.equal(db.prepare("SELECT count(*) AS n FROM task_events WHERE task_id = ? AND action = 'Принята в работу'").get(item.id).n, 1)
  assert.equal(task(item.id).version, 1)
  assert.throws(() => op(employee, 'problem', { task: item.id, version: 0, comment: 'Ошибка' }), error => error.status === 409)
})

test('задачу отдела может занять только один сотрудник своего отдела', () => {
  const item = create({ department, employee: '' })
  assert.equal(item.claimed, 0)
  assert.throws(() => change(stranger, 'accept', item.id), /недоступна/)
  change(colleague, 'accept', item.id)
  assert.equal(task(item.id).assigned_to, colleague.id)
  assert.throws(() => op(employee, 'accept', { task: item.id, version: 0 }), error => error.status === 409 && /уже принял/.test(error.message))
})

test('принятие чек-листа в интерфейсе, очереди и на сервере учитывает членство и исполнителя', t => {
  const { canAcceptTask } = require(join(directory, 'compiled/work/task-state.js'))
  const { projectTasks } = require(join(directory, 'compiled/work/projection.js'))
  db.exec('SAVEPOINT checklist_accept')
  t.after(() => db.exec('ROLLBACK TO checklist_accept; RELEASE checklist_accept'))
  db.prepare('UPDATE users SET is_superadmin = 1 WHERE id = ?').run(stranger.id)
  op(manager, 'template', { title: 'Закрытие смены', time: '23:00', items: ['Свет выключен'], department })
  const template = snapshot(manager).templates.find(item => item.title === 'Закрытие смены')
  runRecurring(Date.parse('2027-01-08T22:22+03:00'))
  const root = getPerson(stranger.id)
  const item = snapshot(root).tasks.find(row => row.template_id === template.id)
  const accept = actor => ({ id: randomUUID(), kind: 'accept', userId: actor.id, task: item.id, version: 0 })
  const viewerDepartment = actor => snapshot(actor).people.find(person => person.id === actor.id).department
  assert.ok(snapshot(root).departments.some(row => row.id === department))
  assert.equal(viewerDepartment(root), null)
  assert.equal(canAcceptTask(item, root, null), true)
  const adminAccept = accept(root)
  assert.equal(projectTasks([item], [adminAccept], root, null)[0].assigned_to, root.id)
  db.prepare('UPDATE users SET is_superadmin = 0 WHERE id = ?').run(root.id)
  assert.throws(() => applyOperation(root, adminAccept), error => error.status === 403)
  db.prepare('UPDATE users SET is_superadmin = 1 WHERE id = ?').run(root.id)
  const queued = accept(employee)
  assert.equal(canAcceptTask(item, employee, viewerDepartment(employee)), true)
  assert.equal(projectTasks([item], [queued], employee, department)[0].assigned_to, employee.id)
  assert.deepEqual(projectTasks([item], [queued], employee, department, queued.id), [item])
  applyOperation(root, adminAccept)
  assert.equal(task(item.id).assigned_to, root.id)
  assert.equal(task(item.id).department_id, department)
  change(root, 'checkItem', item.id, { index: 0, checked: true })
  assert.throws(() => applyOperation(employee, queued), error => error.status === 409)
  const assigned = create({ department, employee: colleague.id })
  assert.equal(canAcceptTask(assigned, employee, department), false)
  assert.equal(canAcceptTask(assigned, colleague, department), true)
  change(root, 'accept', assigned.id)
  assert.equal(task(assigned.id).assigned_to, root.id)
  assert.equal(canAcceptTask({ ...assigned, initiative: 1 }, root, null), false)
})

test('задача отдела сохраняет выбранного ответственного и первоначальную фотографию', () => {
  const item = create({ department, employee: colleague.id, photo: 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoQABAAAgA0JaQAA3AA/vuUAAA=' })
  assert.equal(item.department_id, department)
  assert.equal(item.assigned_to, colleague.id)
  assert.equal(item.claimed, 1)
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM task_events WHERE task_id = ? AND action = 'Задача создана' AND photo IS NOT NULL").get(item.id).n, 1)
  assert.throws(() => create({ department, employee: stranger.id }), /недоступен/)
})

test('открытый отдел принимает поручения сотрудников без доступа к другим задачам', () => {
  const otherTask = create()
  const fields = { title: 'Починить вытяжку', description: 'Проверить вентилятор', deadline: '2026-11-08T12:00', employee: employee.id }
  const setting = { department, enabled: true }
  assert.throws(() => op(stranger, 'create', fields), /Нет права/)
  assert.throws(() => op(manager, 'departmentTaskIntake', setting), /главный администратор/)

  db.prepare('UPDATE users SET is_superadmin = 1 WHERE id = ?').run(manager.id)
  try { op(getPerson(manager.id), 'departmentTaskIntake', setting) }
  finally { db.prepare('UPDATE users SET is_superadmin = 0 WHERE id = ?').run(manager.id) }
  const person = snapshot(stranger).people.find(person => person.id === employee.id)
  assert.equal(person.taskAssignable, true)
  assert.equal(person.assignable, false)
  assert.equal(snapshot(stranger).people.find(person => person.id === manager.id).taskAssignable, true)
  assert.equal(snapshot(stranger).tasks.some(item => item.id === otherTask.id), false)
  assert.throws(() => change(stranger, 'accept', otherTask.id), /недоступна/)
  assert.throws(() => op(stranger, 'create', { ...fields, department }), /Нет права/)
  assert.throws(() => op(stranger, 'shift', { ...fields, start: '2026-11-08T08:00', end: '2026-11-08T16:00' }), /ответственного/)
  assert.throws(() => op(stranger, 'template', { ...fields, items: ['Проверить'], time: '10:00' }), /Нет права/)
  op(stranger, 'create', { ...fields, require_review: true })
  const created = snapshot(stranger).tasks.find(task => task.title === fields.title)
  assert.equal(created.assigned_to, employee.id)
  assert.equal(created.department_id, null)
  assert.equal(snapshot(employee).tasks.some(item => item.id === created.id), true)
  change(employee, 'accept', created.id)
  change(employee, 'complete', created.id)
  change(stranger, 'approve', created.id)
  assert.equal(task(created.id).workflow, 'выполнена')

  db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(employee.id)
  try { assert.throws(() => op(stranger, 'create', fields), /Нет права/) }
  finally { db.prepare('UPDATE users SET is_active = 1 WHERE id = ?').run(employee.id) }
  db.prepare('UPDATE users SET is_superadmin = 1 WHERE id = ?').run(manager.id)
  try { op(getPerson(manager.id), 'departmentTaskIntake', { ...setting, enabled: false }) }
  finally { db.prepare('UPDATE users SET is_superadmin = 0 WHERE id = ?').run(manager.id) }
  assert.throws(() => op(stranger, 'create', fields), /Нет права/)
  assert.equal(snapshot(stranger).people.find(person => person.id === employee.id).taskAssignable, false)
  assert.equal(snapshot(stranger).tasks.find(task => task.id === created.id).assigned_to, employee.id)
  change(stranger, 'delete', created.id)
})

test('тихие часы по Москве откладывают push, в том числе через полночь', async t => {
  const initial = getQuietHours()
  assert.deepEqual(initial, { quiet_enabled: 1, quiet_start: '00:00', quiet_end: '11:00', timezone_offset: 180 })
  const at = time => Date.parse(`2026-12-01T${time}+03:00`)
  assert.equal(pushLifetime(initial, at('00:00:00')), null)
  assert.equal(pushLifetime(initial, at('10:59:59')), null)
  assert.equal(pushLifetime(initial, at('11:00:00')), 3600)
  assert.equal(pushLifetime(initial, at('23:59:30.500')), 29)
  const fields = { enabled: true, start: '22:30', end: '07:15' }
  assert.throws(() => op(manager, 'quietHours', fields), /главному администратору/)
  db.prepare('UPDATE users SET is_superadmin = 1 WHERE id = ?').run(manager.id)
  const root = getPerson(manager.id)
  const push = require('web-push')
  const keys = push.generateVAPIDKeys()
  const env = { NEXT_PUBLIC_VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: 'mailto:push@example.test' }
  const originalEnv = Object.entries(env).map(([key]) => [key, process.env[key]])
  Object.assign(process.env, env)
  const endpoint = 'https://fcm.googleapis.com/fcm/send/quiet-hours-test'
  const receiverKey = createECDH('prime256v1').generateKeys().toString('base64url')
  const subscription = JSON.stringify({ endpoint, keys: { p256dh: receiverKey, auth: randomBytes(16).toString('base64url') } })
  const notification = Number(db.prepare('INSERT INTO notifications (user_id, message, created_at) VALUES (?, ?, ?)').run(stranger.id, 'Ночная задача', at('02:00:00')).lastInsertRowid)
  t.after(() => {
    for (const [key, value] of originalEnv) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    db.prepare('DELETE FROM subscriptions WHERE endpoint = ?').run(endpoint)
    db.prepare('DELETE FROM notifications WHERE id = ?').run(notification)
    op(root, 'quietHours', { enabled: true, start: initial.quiet_start, end: initial.quiet_end })
    db.prepare('UPDATE users SET is_superadmin = 0 WHERE id = ?').run(manager.id)
  })
  assert.throws(() => op(root, 'quietHours', { ...fields, start: '25:30' }), /время/)
  assert.throws(() => op(root, 'quietHours', { ...fields, end: fields.start }), /разное время/)
  op(root, 'quietHours', fields)
  assert.equal(pushLifetime(getQuietHours(), at('22:30:00')), null)
  assert.equal(pushLifetime(getQuietHours(), at('07:14:00')), null)
  assert.equal(pushLifetime(getQuietHours(), at('07:15:00')), 3600)
  db.prepare('INSERT INTO subscriptions VALUES (?, ?, ?)').run(endpoint, stranger.id, subscription)
  const row = () => db.prepare('SELECT pushed_at FROM notifications WHERE id = ?').get(notification)
  let now = at('02:00:00')
  t.mock.method(Date, 'now', () => now)
  const send = t.mock.method(https, 'request', (_options, callback) => {
    const response = Object.assign(new EventEmitter(), { statusCode: 201, headers: {} })
    return Object.assign(new EventEmitter(), { write() {}, end() { callback(response); response.emit('end') } })
  })
  assert.deepEqual(await deliverNotifications(), { configured: true, delivered: 0 })
  assert.equal(send.mock.callCount(), 0)
  assert.equal(row().pushed_at, null)
  now = at('07:15:00')
  assert.deepEqual(await deliverNotifications(), { configured: true, delivered: 1 })
  assert.equal(send.mock.calls[0].arguments[0].headers.TTL, 3600)
  assert.equal(row().pushed_at, now)
  op(root, 'quietHours', { ...fields, enabled: false })
  assert.equal(pushLifetime(getQuietHours(), at('02:00:00')), 3600)
})

test('смена не закрывается до принятия незавершённой задачи', () => {
  op(manager, 'shift', { title: 'Утренняя', employee: employee.id, start: '2026-11-08T08:00', end: '2026-11-08T16:00' })
  const shift = db.prepare('SELECT id FROM shifts ORDER BY id DESC LIMIT 1').get().id
  const item = create({ shift })
  change(employee, 'accept', item.id)
  assert.throws(() => op(employee, 'closeShift', { shift }), /Сначала завершите/)
  change(employee, 'handover', item.id, { employee: colleague.id, comment: 'Не хватило времени. Осталось проверить зал.' })
  assert.equal(task(item.id).assigned_to, employee.id)
  assert.throws(() => op(employee, 'closeShift', { shift }), /Сначала завершите/)
  change(colleague, 'takeover', item.id)
  assert.equal(task(item.id).assigned_to, colleague.id)
  op(employee, 'closeShift', { shift })
  assert.ok(db.prepare('SELECT closed_at FROM shifts WHERE id = ?').get(shift).closed_at)
})

test('свободная делегация сразу меняет исполнителя, в том числе на руководителя, и позволяет закрыть смену', () => {
  const grant = { department, enabled: true }
  assert.throws(() => op(manager, 'departmentDelegation', grant), error => error.status === 403)
  db.prepare('UPDATE users SET is_superadmin = 1 WHERE id = ?').run(stranger.id)
  let enabled = false
  try {
    assert.equal(snapshot(employee).user.can_delegate_freely, false)
    op(stranger, 'departmentDelegation', grant)
    enabled = true
    assert.equal(snapshot(employee).user.can_delegate_freely, true)
    op(manager, 'shift', { title: 'Делегация', employee: employee.id, start: '2026-11-08T08:00', end: '2026-11-08T16:00' })
    const shift = db.prepare('SELECT MAX(id) AS id FROM shifts').get().id
    const item = create({ shift })
    change(employee, 'accept', item.id)
    const current = snapshot(employee).tasks.find(row => row.id === item.id)
    const queued = { userId: employee.id, id: randomUUID(), kind: 'delegate', task: item.id, version: current.version, employee: colleague.id, comment: 'Осталось проверить зал' }
    const projectTasks = require(join(directory, 'compiled/work/projection.js')).projectTasks
    const [projected] = projectTasks([current], [queued], employee)
    applyOperation(employee, queued)
    applyOperation(employee, queued)
    const received = snapshot(colleague)
    const saved = received.tasks.find(row => row.id === item.id)
    assert.deepEqual(saved, projected)
    assert.equal(saved.assigned_to, colleague.id)
    assert.equal(saved.workflow, 'в работе')
    assert.equal(saved.version, current.version + 1)
    assert.deepEqual(received.handovers.filter(row => row.task_id === item.id).map(row => [row.to_id, Boolean(row.accepted_at)]), [[colleague.id, true]])
    assert.equal(received.notifications.filter(row => row.message.includes('Ответственность передана')).length, 1)
    assert.equal(received.events.filter(row => row.task_id === item.id && row.action === 'Ответственность передана').length, 1)
    change(colleague, 'delegate', item.id, { employee: manager.id, comment: 'Передаю руководителю' })
    assert.equal(task(item.id).assigned_to, manager.id)
    op(employee, 'closeShift', { shift })
  } finally {
    if (enabled) op(stranger, 'departmentDelegation', { ...grant, enabled: false })
    db.prepare('UPDATE users SET is_superadmin = 0 WHERE id = ?').run(stranger.id)
  }
})

test('свободная делегация перепроверяет права, владельца и отдел при синхронизации', () => {
  const item = create()
  const payload = { id: randomUUID(), kind: 'delegate', task: item.id, version: item.version, employee: colleague.id, comment: 'Остаток работы' }
  const grant = { department, enabled: true }
  const denied = error => error.status === 403
  assert.throws(() => applyOperation(employee, payload), denied)
  db.prepare('UPDATE users SET is_superadmin = 1 WHERE id = ?').run(stranger.id)
  try {
    op(stranger, 'departmentDelegation', grant)
    assert.throws(() => applyOperation(manager, payload), denied)
    assert.throws(() => applyOperation(employee, { ...payload, employee: stranger.id }), denied)
    assert.throws(() => applyOperation(employee, { ...payload, employee: employee.id }), denied)
    db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(colleague.id)
    assert.throws(() => applyOperation(employee, payload), denied)
    db.prepare('UPDATE users SET is_active = 1 WHERE id = ?').run(colleague.id)
    change(employee, 'handover', item.id, { employee: colleague.id, comment: 'Обычная передача' })
    assert.throws(() => applyOperation(employee, payload), error => error.status === 409)
    assert.throws(() => applyOperation(employee, { ...payload, version: task(item.id).version }), /ожидает принятия/)
    change(employee, 'cancelHandover', item.id)
    const queued = { ...payload, version: task(item.id).version }
    op(stranger, 'departmentDelegation', { ...grant, enabled: false })
    assert.throws(() => applyOperation(employee, queued), denied)
    assert.equal(task(item.id).assigned_to, employee.id)
    assert.equal(task(item.id).version, queued.version)
  } finally {
    op(stranger, 'departmentDelegation', { ...grant, enabled: false })
    db.prepare('UPDATE users SET is_superadmin = 0 WHERE id = ?').run(stranger.id)
    db.prepare('UPDATE users SET is_active = 1 WHERE id = ?').run(colleague.id)
  }
})

test('повторяющийся чек-лист создаёт одну задачу со всеми пунктами на рабочий день', () => {
  const items = ['Убрать зал', 'Проверить кухню']
  op(manager, 'template', { title: 'Открытие', items, time: '10:00', department, employee: colleague.id, require_review: true })
  const template = snapshot(manager).templates[0]
  assert.deepEqual(template.items, items)
  const rows = () => db.prepare('SELECT * FROM tasks WHERE template_id = ? ORDER BY id').all(template.id)
  runRecurring(Date.parse('2026-11-08T20:59:00Z'))
  runRecurring(Date.parse('2026-11-08T20:59:00Z'))
  assert.equal(rows().length, 1)
  const first = rows()[0]
  const current = () => snapshot(colleague).tasks.find(item => item.id === first.id)
  assert.equal(first.title, 'Открытие')
  assert.equal(first.assigned_to, colleague.id)
  assert.equal(first.claimed, 1)
  assert.deepEqual(current().checklist, items.map(text => ({ text, checked: false })))
  assert.throws(() => change(colleague, 'problem', first.id, { comment: 'Нет инвентаря' }), /примите/)
  assert.throws(() => change(colleague, 'checkItem', first.id, { index: 0, checked: true }), error => error.status === 403)
  change(colleague, 'accept', first.id)
  assert.throws(() => change(colleague, 'complete', first.id), /пункты/)
  assert.throws(() => change(employee, 'checkItem', first.id, { index: 0, checked: true }), error => error.status === 403)
  change(colleague, 'checkItem', first.id, { index: 0, checked: true })
  const projectTasks = require(join(directory, 'compiled/work/projection.js')).projectTasks
  const queued = { userId: colleague.id, task: first.id, version: current().version, kind: 'checkItem', index: 1, checked: true }
  const projected = projectTasks([current()], [queued], colleague)[0]
  assert.deepEqual(projected.checklist.map(item => item.checked), [true, true])
  assert.deepEqual(current().checklist.map(item => item.checked), [true, false])
  change(colleague, 'checkItem', first.id, { index: 1, checked: true })
  change(colleague, 'complete', first.id)
  assert.equal(task(first.id).workflow, 'на проверке')
  runRecurring(Date.parse('2026-11-09T07:59:59Z'))
  assert.equal(rows().length, 1)
  assert.equal(current().workflow, 'на проверке')
  runRecurring(Date.parse('2026-11-09T08:00:00Z'))
  assert.equal(current(), undefined)
  assert.equal(rows().length, 2)
  assert.deepEqual(snapshot(colleague).tasks.find(item => item.id === rows()[1].id).checklist, items.map(text => ({ text, checked: false })))
  op(manager, 'toggleTemplate', { template: template.id })
  runRecurring(Date.parse('2026-11-10T00:00:00Z'))
  assert.equal(rows().length, 2)
})

test('ночная смена сохраняет отметки после полуночи и уходит из списков в выходной', t => {
  const update = db.prepare('UPDATE organization_settings SET quiet_enabled = ?, quiet_start = ?, quiet_end = ? WHERE id = 1')
  const original = getQuietHours()
  t.after(() => update.run(original.quiet_enabled, original.quiet_start, original.quiet_end))
  update.run(1, '02:00', '09:00')
  const at = time => Date.parse(`2027-01-${time}+03:00`)
  const ordinary = create({ items: ['Один раз'] })
  op(manager, 'template', { title: 'Закрытие ночной смены', time: '02:00', items: ['Зал', 'Кухня'], weekdays: 16, department })
  const template = snapshot(manager).templates.find(item => item.title === 'Закрытие ночной смены')
  const visible = () => snapshot(employee).tasks.filter(item => item.template_id === template.id)
  runRecurring(at('08T23:55'))
  const [friday] = visible()
  change(employee, 'accept', friday.id)
  change(employee, 'checkItem', friday.id, { index: 0, checked: true })
  runRecurring(at('09T01:59'))
  assert.equal(visible()[0].id, friday.id)
  assert.equal(visible()[0].checklist[0].checked, true)
  assert.equal(friday.deadline, at('09T02:00'))
  const reminders = () => db.prepare('SELECT count(*) AS n FROM notifications WHERE dedupe LIKE ?').get(`reminder:${friday.id}:%`).n
  const previous = reminders()
  runRecurring(at('09T09:00'))
  assert.deepEqual(visible(), [])
  assert.equal(reminders(), previous)
  assert.ok(snapshot(employee).tasks.some(item => item.id === ordinary.id))
  runRecurring(at('15T09:00'))
  runRecurring(at('15T09:01'))
  assert.deepEqual(visible().map(item => [item.workflow, item.claimed, item.checklist.map(point => point.checked)]), [['новая', 0, [false, false]]])
  assert.equal(db.prepare('SELECT count(*) AS n FROM tasks WHERE template_id = ?').get(template.id).n, 2)
  op(manager, 'toggleTemplate', { template: template.id })
})

test('граница рабочего дня учитывает тихие часы через полночь и их отключение', () => {
  const { checklistDay } = require(join(directory, 'compiled/operations/quiet-hours.js'))
  const settings = { quiet_enabled: 1, quiet_start: '23:30', quiet_end: '07:15', timezone_offset: 330 }
  const start = Date.parse('2027-01-02T07:15+05:30')
  assert.equal(checklistDay(settings, start - 1).date, '2027-01-01')
  assert.deepEqual(checklistDay(settings, start), { date: '2027-01-02', start, next: start + 86400000 })
  const midnight = Date.parse('2027-01-02T00:00+05:30')
  assert.equal(checklistDay({ ...settings, quiet_enabled: 0 }, midnight - 1).date, '2027-01-01')
  assert.equal(checklistDay({ ...settings, quiet_enabled: 0 }, midnight).start, midnight)
})

test('старый шаблон сохраняет уже созданные задачи и объединяет пункты со следующего дня', () => {
  const template = Number(db.prepare('INSERT INTO templates (title, items, assigned_to, created_by, time) VALUES (?, ?, ?, ?, ?)').run('Старый шаблон', 'Первый\nВторой', employee.id, manager.id, '10:00').lastInsertRowid)
  const legacy = create({ title: 'Первый' })
  db.prepare('UPDATE tasks SET template_id = ?, occurrence = ? WHERE id = ?').run(template, '2026-11-12:0', legacy.id)
  const rows = () => db.prepare('SELECT id, occurrence, checklist_items FROM tasks WHERE template_id = ? ORDER BY id').all(template)
  runRecurring(Date.parse('2026-11-12T08:00:00Z'))
  assert.deepEqual(rows(), [{ id: legacy.id, occurrence: '2026-11-12:0', checklist_items: null }])
  runRecurring(Date.parse('2026-11-13T08:00:00Z'))
  assert.equal(rows().length, 2)
  assert.deepEqual(JSON.parse(rows()[1].checklist_items).map(item => item.text), ['Первый', 'Второй'])
  op(manager, 'toggleTemplate', { template })
})

test('старый пункт, похожий на JSON, сохраняется буквально', () => {
  const template = Number(db.prepare('INSERT INTO templates (title, items, assigned_to, created_by, time) VALUES (?, ?, ?, ?, ?)').run('Старый формат', '[]', employee.id, manager.id, '10:00').lastInsertRowid)
  assert.deepEqual(snapshot(manager).templates.find(item => item.id === template).items, ['[]'])
  runRecurring(Date.parse('2026-11-14T08:00:00Z'))
  const row = db.prepare('SELECT checklist_items FROM tasks WHERE template_id = ?').get(template)
  assert.deepEqual(JSON.parse(row.checklist_items), [{ text: '[]', checked: false }])
  op(manager, 'toggleTemplate', { template })
})

test('отдел публикует объявления только после разрешения главного администратора', () => {
  const notice = { title: 'График', content: 'Общий график', category: 'объявление' }
  const grant = { department, enabled: true }
  assert.throws(() => op(manager, 'departmentPublishing', grant), error => error.status === 403)
  db.prepare('UPDATE users SET is_superadmin = 1 WHERE id = ?').run(stranger.id)
  try {
    op(stranger, 'departmentPublishing', { ...grant, enabled: false })
    assert.throws(() => op(manager, 'publish', notice), error => error.status === 403)
    op(stranger, 'departmentPublishing', grant)
    assert.equal(snapshot(employee).user.can_publish_notices, true)
    op(employee, 'publish', notice)
    assert.equal(snapshot(stranger).notices[0].title, notice.title)
    op(stranger, 'departmentPublishing', { ...grant, enabled: false })
    assert.throws(() => op(employee, 'publish', notice), error => error.status === 403)
  } finally {
    db.prepare('UPDATE departments SET can_publish_notices = 1 WHERE id = ?').run(department)
    db.prepare('UPDATE users SET is_superadmin = 0 WHERE id = ?').run(stranger.id)
  }
})

test('общее объявление видно всем, ознакомление не дублируется', () => {
  assert.throws(() => op(stranger, 'publish', { title: 'Тест', content: 'Текст', category: 'объявление' }), /нет права/)
  op(manager, 'publish', { title: 'Тест', content: 'Текст', category: 'объявление' })
  const notice = db.prepare('SELECT MAX(id) AS id FROM updates').get().id
  assert.ok(snapshot(stranger).notices.some(item => item.id === notice))
  op(employee, 'ack', { notice })
  op(employee, 'ack', { notice })
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM acknowledgements WHERE update_id = ?').get(notice).n, 1)
  assert.equal(snapshot(stranger).tasks.length, 0)
})

test('адресное объявление и уведомления доступны только выбранным отделам', () => {
  const second = Number(db.prepare("INSERT INTO departments (name) VALUES ('Кухня')").run().lastInsertRowid)
  const fields = { title: 'Адресный график', content: 'График отделов', category: 'объявление' }
  assert.throws(() => op(manager, 'publish', { ...fields, departmentIds: [] }), error => error.status === 400)
  assert.throws(() => op(manager, 'publish', { ...fields, departmentIds: [90000] }), error => error.status === 400)
  op(manager, 'publish', { ...fields, departmentIds: [department, second, department] })
  const notice = snapshot(employee).notices[0]
  assert.equal(notice.title, fields.title)
  assert.deepEqual(notice.department_ids, [department, second])
  assert.ok(snapshot(employee).notifications.some(item => item.message.includes(fields.title)))
  assert.ok(!snapshot(stranger).notices.some(item => item.id === notice.id))
  assert.ok(!snapshot(stranger).notifications.some(item => item.message.includes(fields.title)))
  assert.throws(() => op(stranger, 'ack', { notice: notice.id }), error => error.status === 404)
  op(employee, 'ack', { notice: notice.id })
  assert.ok(snapshot(manager).acknowledgements.some(item => item.update_id === notice.id))
})

test('руководитель вне аудитории не видит действия подчинённого с адресным объявлением', () => {
  db.prepare('UPDATE users SET manager_id = ? WHERE id = ?').run(stranger.id, manager.id)
  try {
    const fields = { title: 'Закрытый график', content: 'Только для отдела', category: 'объявление' }
    const activityBefore = snapshot(stranger).activity.map(event => event.id)
    op(manager, 'publish', { ...fields, departmentIds: [department] })
    const notice = snapshot(manager).notices[0].id
    op(manager, 'editNotice', { ...fields, notice, version: 0, content: 'Уточнение' })
    op(manager, 'ack', { notice })
    assert.deepEqual(snapshot(stranger).activity.map(event => event.id), activityBefore)
    assert.throws(() => op(stranger, 'editNotice', { ...fields, notice, version: 1 }), error => error.status === 404)
  } finally {
    db.prepare('UPDATE users SET manager_id = NULL WHERE id = ?').run(manager.id)
  }
})

test('автор редактирует опубликованное объявление без повторной публикации', () => {
  op(manager, 'publish', { title: 'График', content: 'Старое время', category: 'объявление' })
  const original = db.prepare('SELECT * FROM updates ORDER BY id DESC LIMIT 1').get()
  op(employee, 'ack', { notice: original.id })
  op(manager, 'editNotice', { notice: original.id, version: 0, title: 'Новый график', content: 'Новое время', category: 'срочное' })
  const updated = snapshot(employee).notices.find(notice => notice.id === original.id)
  assert.equal(updated.title, 'Новый график')
  assert.equal(updated.content, 'Новое время')
  assert.equal(updated.category, 'срочное')
  assert.equal(updated.created_at, original.created_at)
  assert.equal(updated.acknowledged, 1)
  assert.equal(updated.read_count, 1)
  assert.equal(updated.version, 1)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM updates WHERE id >= ?').get(original.id).n, 1)
})

test('чужое объявление может изменить только главный администратор', () => {
  op(manager, 'publish', { title: 'График', content: 'Исходный текст', category: 'объявление' })
  const notice = snapshot(manager).notices[0].id
  const edit = { notice, version: 0, title: 'График', content: 'Изменённый текст', category: 'объявление' }
  assert.equal(snapshot(manager).notices[0].can_edit, true)
  assert.equal(snapshot(employee).notices[0].can_edit, false)
  assert.throws(() => op(employee, 'editNotice', edit), error => error.status === 403)
  db.prepare('UPDATE users SET is_superadmin = 1 WHERE id = ?').run(employee.id)
  try {
    assert.equal(snapshot(getPerson(employee.id)).notices[0].can_edit, true)
    op(employee, 'editNotice', edit)
    assert.equal(snapshot(manager).notices[0].content, edit.content)
  } finally {
    db.prepare('UPDATE users SET is_superadmin = 0 WHERE id = ?').run(employee.id)
  }
})

test('устаревшая правка не перезаписывает объявление', () => {
  op(manager, 'publish', { title: 'График', content: 'Исходный текст', category: 'объявление' })
  const notice = snapshot(manager).notices[0].id
  const edit = { notice, version: 0, title: 'График', content: 'Первая правка', category: 'объявление' }
  op(manager, 'editNotice', edit)
  assert.throws(() => op(manager, 'editNotice', { ...edit, content: 'Устаревшая правка' }), error => error.status === 409)
  assert.equal(snapshot(manager).notices[0].content, edit.content)
})

test('просрочка вычисляется по сроку, изменение срока снимает её', () => {
  const item = create()
  assert.equal(isOverdue(item, Date.parse('2026-11-09')), true)
  change(manager, 'reschedule', item.id, { deadline: '2026-11-10T12:00', comment: 'Перенос согласован' })
  assert.equal(isOverdue(task(item.id), Date.parse('2026-11-09')), false)
})

test('резервная копия содержит фотографии и проходит проверку SQLite', async () => {
  const { backup } = await import('../scripts/backup.mjs')
  await backup()
  const file = readdirSync(join(process.env.DATA_DIR, 'backups')).find(name => name.endsWith('.sqlite'))
  const copy = new Database(join(process.env.DATA_DIR, 'backups', file), { readonly: true })
  assert.equal(copy.pragma('integrity_check', { simple: true }), 'ok')
  assert.ok(copy.prepare('SELECT COUNT(*) AS n FROM task_events WHERE photo IS NOT NULL').get().n > 0)
  copy.close()
})

test('инициативы личные, редактируются и удаляются автором без уведомления руководителя', () => {
  const before = db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?').get(manager.id).n
  op(employee, 'initiative', { title: 'Моя идея', description: 'Личный план', deadline: '2026-12-01T12:00', require_review: true })
  const item = db.prepare('SELECT * FROM tasks ORDER BY id DESC LIMIT 1').get()
  assert.ok(!snapshot(manager).activity.some(event => event.user_id === employee.id && event.kind === 'initiative'))
  assert.equal(item.initiative, 1)
  assert.equal(item.require_review, 0)
  assert.ok(snapshot(employee).tasks.some(row => row.id === item.id))
  assert.ok(!snapshot(manager).tasks.some(row => row.id === item.id))
  assert.throws(() => change(manager, 'delete', item.id), /недоступна/)
  change(employee, 'edit', item.id, { title: 'Новая идея', description: 'План', deadline: '2026-12-02T12:00', priority: 'низкий' })
  assert.equal(task(item.id).title, 'Новая идея')
  change(employee, 'delete', item.id)
  assert.ok(!snapshot(employee).tasks.some(row => row.id === item.id))
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?').get(manager.id).n, before)
})

test('поручение защищено от изменения исполнителем, запрос удаления получает автор', () => {
  const item = create()
  for (const kind of ['edit', 'delete', 'reschedule']) assert.throws(() => change(employee, kind, item.id), error => error.status === 403)
  change(employee, 'requestDelete', item.id, { comment: 'Больше не актуально' })
  assert.equal(task(item.id).deletion_requested, 1)
  assert.ok(db.prepare("SELECT id FROM notifications WHERE user_id = ? AND message LIKE '%Запрошено удаление%Больше не актуально%'").get(manager.id))
  change(manager, 'denyDelete', item.id, { comment: 'Нужно закончить' })
  assert.equal(task(item.id).deletion_requested, 0)
  change(employee, 'requestDelete', item.id, { comment: 'Повторный запрос' })
  change(manager, 'delete', item.id)
  assert.equal(task(item.id).deleted, 1)
  assert.ok(!snapshot(employee).tasks.some(row => row.id === item.id))
  assert.ok(db.prepare("SELECT id FROM notifications WHERE user_id = ? AND message LIKE '%Задача удалена%'").get(employee.id))
})

test('напоминание по умолчанию накануне в полдень, повтор каждые четыре часа и индивидуальная подготовка', () => {
  const item = create({ deadline: '2027-01-04T23:00' })
  const count = id => db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND dedupe LIKE ?').get(employee.id, `reminder:${id}:%`).n
  const start = Date.parse('2027-01-03T09:00:00Z')
  runRecurring(start - 1)
  assert.equal(count(item.id), 0)
  runRecurring(start)
  runRecurring(start + 1)
  assert.equal(count(item.id), 1)
  runRecurring(start + 4 * 3600000 - 1)
  assert.equal(count(item.id), 1)
  runRecurring(start + 4 * 3600000)
  assert.equal(count(item.id), 2)
  const custom = create({ deadline: '2027-01-10T18:00', reminder_hours: '72' })
  const customStart = Date.parse('2027-01-07T15:00:00Z')
  runRecurring(customStart - 1)
  assert.equal(count(custom.id), 0)
  runRecurring(customStart)
  assert.equal(count(custom.id), 1)
  change(employee, 'accept', custom.id)
  change(employee, 'complete', custom.id)
  runRecurring(customStart + 4 * 3600000)
  assert.equal(count(custom.id), 1)
  assert.throws(() => create({ reminder_hours: -1 }), /время подготовки/)
  change(manager, 'edit', item.id, { title: item.title, description: item.description, deadline: '2027-01-04T23:00', priority: 'высокий', reminder_hours: '12' })
  assert.equal(task(item.id).reminder_hours, 12)
})

test('любой главный администратор назначает других, последний защищён, устаревшие права не принимаются', () => {
  db.prepare('UPDATE users SET is_superadmin = 1 WHERE id = ?').run(stranger.id)
  const root = getPerson(stranger.id)
  assert.throws(() => op(employee, 'superadmin', { person: colleague.id, enabled: true, previous: 0 }), error => error.status === 403)
  op(root, 'superadmin', { person: colleague.id, enabled: true, previous: 0 })
  const second = getPerson(colleague.id)
  op(second, 'superadmin', { person: employee.id, enabled: true, previous: 0 })
  assert.equal(getPerson(employee.id).is_superadmin, 1)
  op(root, 'superadmin', { person: colleague.id, enabled: false, previous: 1 })
  assert.throws(() => op(second, 'superadmin', { person: manager.id, enabled: true, previous: 0 }), error => error.status === 403)
  op(root, 'superadmin', { person: employee.id, enabled: false, previous: 1 })
  assert.throws(() => op(root, 'superadmin', { person: root.id, enabled: false, previous: 1 }), /последнего/)
  db.prepare('UPDATE users SET is_superadmin = 0 WHERE id = ?').run(root.id)
})

test('цепочка создания, изменения и удаления без сети синхронизируется по UUID один раз', () => {
  const creation = { id: randomUUID(), kind: 'initiative', userId: employee.id, title: 'Офлайн', description: 'План', deadline: '2027-01-01T12:00', priority: 'средний' }
  const projectTasks = require(join(directory, 'compiled/work/projection.js')).projectTasks
  const local = projectTasks([], [creation], employee)[0]
  assert.ok(local.id < 0)
  const edit = { id: randomUUID(), kind: 'edit', userId: employee.id, taskOperation: creation.id, version: 0, title: 'Изменено без сети', description: 'План 2', deadline: '2027-01-02T12:00', priority: 'высокий' }
  const remove = { id: randomUUID(), kind: 'delete', userId: employee.id, taskOperation: creation.id, version: 1 }
  assert.equal(projectTasks([], [creation, edit], employee)[0].title, edit.title)
  assert.equal(projectTasks([], [creation, edit], employee)[0].version, 1)
  assert.equal(projectTasks([], [creation, edit, remove], employee).length, 0)
  for (const operation of [creation, edit, remove]) { applyOperation(employee, operation); applyOperation(employee, operation) }
  const saved = db.prepare('SELECT * FROM tasks WHERE client_id = ?').get(creation.id)
  assert.equal(saved.title, edit.title)
  assert.equal(saved.deleted, 1)
  assert.equal(saved.version, 2)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM task_events WHERE task_id = ?').get(saved.id).n, 3)
})

test('изменения задачи уведомляют автора и исполнителя, повторы и отказы не создают событий', () => {
  const item = create()
  const counts = id => db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?').get(id).n
  for (const [actor, kind, fields] of [[employee, 'accept', {}], [employee, 'problem', { comment: 'Нужно оборудование' }], [manager, 'reschedule', { deadline: '2027-01-10T12:00', comment: 'Ожидаем поставку' }], [employee, 'complete', { comment: 'Готово' }]]) {
    const before = [counts(manager.id), counts(employee.id), counts(stranger.id)]
    const operation = { id: randomUUID(), kind, task: item.id, version: task(item.id).version, ...fields }
    applyOperation(actor, operation)
    applyOperation(actor, operation)
    assert.equal(counts(manager.id), before[0] + 1)
    assert.equal(counts(employee.id), before[1] + 1)
    assert.equal(counts(stranger.id), before[2])
  }
  const before = counts(employee.id)
  assert.throws(() => change(employee, 'delete', item.id))
  assert.equal(counts(employee.id), before)
})

test('часовой пояс организации применяется к срокам, сменам, чек-листам и уведомлениям', t => {
  const settings = { enabled: true, start: '00:00', end: '11:00', timeZoneOffset: 330 }
  const old = create({ deadline: '2027-01-03T08:00' })
  assert.throws(() => op(manager, 'quietHours', settings), /главному администратору/)
  db.prepare('UPDATE users SET is_superadmin = 1 WHERE id = ?').run(manager.id)
  const root = getPerson(manager.id)
  t.after(() => {
    op(root, 'quietHours', { ...settings, timeZoneOffset: 180 })
    db.prepare('UPDATE users SET is_superadmin = 0 WHERE id = ?').run(manager.id)
  })
  assert.throws(() => op(root, 'quietHours', { ...settings, timeZoneOffset: 999 }), /часовой пояс/)
  op(root, 'quietHours', settings)
  assert.equal(snapshot(employee).timeZoneOffset, 330)
  assert.equal(task(old.id).deadline, Date.parse('2027-01-03T05:00Z'))
  const item = create({ title: 'Проверка пояса', deadline: '2027-01-03T08:00' })
  assert.equal(item.deadline, Date.parse('2027-01-03T02:30Z'))
  const queued = create({ deadline: '2027-01-03T08:00', timeZoneOffset: 180 })
  assert.equal(queued.deadline, old.deadline)
  const { localDateTime } = require(join(directory, 'compiled/dates/index.js'))
  const { projectTasks } = require(join(directory, 'compiled/work/projection.js'))
  const offline = projectTasks([], [{ id: randomUUID(), userId: manager.id, kind: 'create', deadline: '2027-01-03T08:00', timeZoneOffset: 330 }], manager)[0]
  assert.equal(offline.deadline, item.deadline)
  assert.equal(localDateTime(Date.parse('2027-01-01T18:29Z'), 330).slice(0, 10), '2027-01-01')
  assert.equal(localDateTime(Date.parse('2027-01-01T18:30Z'), 330).slice(0, 10), '2027-01-02')
  op(manager, 'shift', { title: 'Смена пояса', employee: employee.id, start: '2027-01-03T08:00', end: '2027-01-03T16:00' })
  assert.equal(db.prepare("SELECT starts_at FROM shifts WHERE title = 'Смена пояса'").get().starts_at, item.deadline)
  op(manager, 'template', { title: 'Чек-лист пояса', employee: employee.id, time: '08:00', items: ['Проверить'] })
  const at = Date.parse
  runRecurring(at('2027-01-01T18:30Z'))
  const generated = db.prepare("SELECT occurrence, deadline FROM tasks WHERE title = 'Чек-лист пояса'").get()
  assert.deepEqual(generated, { occurrence: '2027-01-01', deadline: at('2027-01-02T02:30Z') })
  const reminders = () => db.prepare('SELECT id FROM notifications WHERE dedupe LIKE ?').all(`reminder:${item.id}:%`)
  runRecurring(at('2027-01-02T06:29Z'))
  assert.equal(reminders().length, 0)
  runRecurring(at('2027-01-02T06:30Z'))
  assert.equal(reminders().length, 2)
  assert.equal(pushLifetime(getQuietHours(), at('2027-01-02T05:29Z')), null)
  assert.equal(pushLifetime(getQuietHours(), at('2027-01-02T05:30Z')), 3600)
})

test('свободная постановка ограничена коллегами своего отдела', () => {
  const fields = { title: 'Вынести мусор', description: 'До открытия', employee: colleague.id, deadline: '2026-12-10T09:00' }
  assert.throws(() => op(employee, 'create', fields), /Нет права/)
  db.prepare('UPDATE departments SET can_assign_within = 1 WHERE id = ?').run(department)
  try {
    assert.equal(snapshot(employee).people.find(person => person.id === colleague.id).taskAssignable, true)
    op(employee, 'create', fields)
    assert.throws(() => op(stranger, 'create', fields), /Нет права/)
    assert.throws(() => op(employee, 'create', { ...fields, employee: stranger.id }), /Нет права/)
  } finally { db.prepare('UPDATE departments SET can_assign_within = 0 WHERE id = ?').run(department) }
})

test('разовая задача с пунктами завершается после всех отметок', () => {
  const item = create({ items: ['Бухгалтерия', 'Кухня', 'Бар'] })
  assert.equal(item.template_id, null)
  change(employee, 'accept', item.id)
  assert.throws(() => change(employee, 'complete', item.id), /все пункты/)
  for (const index of [0, 1, 2]) change(employee, 'checkItem', item.id, { index, checked: true })
  change(employee, 'complete', item.id)
  assert.equal(task(item.id).workflow, 'выполнена')
})

test('расписание учитывает выбранные дни и их изменение', () => {
  const fields = { title: 'Будни', employee: employee.id, time: '10:00', items: ['Открыть'], weekdays: 31 }
  assert.throws(() => op(manager, 'template', { ...fields, weekdays: 0 }), /день недели/)
  op(manager, 'template', fields)
  const template = snapshot(manager).templates.find(item => item.title === 'Будни')
  const dates = () => db.prepare('SELECT occurrence FROM tasks WHERE template_id = ? ORDER BY occurrence').all(template.id).map(row => row.occurrence)
  runRecurring(Date.parse('2027-01-08T12:00Z'))
  runRecurring(Date.parse('2027-01-09T12:00Z'))
  assert.deepEqual(dates(), ['2027-01-08'])
  op(manager, 'editTemplate', { ...fields, weekdays: 32, template: template.id, version: template.version })
  runRecurring(Date.parse('2027-01-09T12:00Z'))
  assert.deepEqual(dates(), ['2027-01-08', '2027-01-09'])
})

test('получатель виден для поручения, но недоступен для передачи за пределы команды', () => {
  db.prepare('UPDATE departments SET accepts_tasks_from_anyone = 1 WHERE id = ?').run(department)
  try {
    const visible = snapshot(stranger).people.find(person => person.id === employee.id)
    assert.equal(visible.taskAssignable, true)
    assert.equal(visible.handoverEligible, false)
    assert.equal(snapshot(employee).people.find(person => person.id === colleague.id).handoverEligible, true)
  } finally { db.prepare('UPDATE departments SET accepts_tasks_from_anyone = 0 WHERE id = ?').run(department) }
})

test('медиа ограничены количеством и длительностью и удаляются вместе с задачей', async () => {
  const { parseMedia } = require(join(directory, 'compiled/operations/media.js'))
  const video = name => 'data:video/webm;base64,' + readFileSync(new URL(`./fixtures/${name}.webm`, import.meta.url)).toString('base64')
  const photo = 'data:image/webp;base64,' + 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoQABAAAgA0JaQAA3AA/vuUAAA='
  await assert.rejects(parseMedia([video('sp-long')]), /до одной минуты/)
  await assert.rejects(parseMedia(['data:image/png;base64,AAAA']), /WebP и WebM/)
  const files = await parseMedia([photo, photo, photo, video('sp-short')])
  const id = randomUUID()
  const operation = { id, kind: 'create', title: 'Вложения', description: 'Проверить файлы', employee: employee.id, deadline: '2027-01-01T10:00' }
  applyOperation(manager, operation, files)
  applyOperation(manager, operation, files)
  const item = db.prepare('SELECT * FROM tasks WHERE client_id = ?').get(id)
  assert.equal(snapshot(employee).media.filter(file => file.task_id === item.id).length, 4)
  assert.equal(snapshot(stranger).media.some(file => file.task_id === item.id), false)
  assert.throws(() => applyOperation(manager, { ...operation, id: randomUUID(), kind: 'edit', task: item.id, version: 0, priority: 'средний' }, files.slice(0, 1)), /трёх фото/)
  change(manager, 'delete', item.id)
  assert.equal(db.prepare('SELECT count(*) AS n FROM task_media WHERE task_id = ?').get(item.id).n, 0)
})

test('удаление задачи очищает фотографии из опубликованных копий', async () => {
  const item = create({ photo: 'data:image/webp;base64,' + 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoQABAAAgA0JaQAA3AA/vuUAAA=' })
  const { backup } = await import('../scripts/backup.mjs')
  await backup()
  const backups = join(process.env.DATA_DIR, 'backups')
  const name = readdirSync(backups).filter(name => name.endsWith('.sqlite')).sort().pop()
  const count = () => {
    const copy = new Database(join(backups, name), { readonly: true })
    try { return copy.prepare('SELECT count(*) AS n FROM task_events WHERE task_id = ? AND photo IS NOT NULL').get(item.id).n }
    finally { copy.close() }
  }
  assert.equal(count(), 1)
  change(manager, 'delete', item.id)
  assert.equal(count(), 0)
})

test('задача принимает описание, пункты или оба и проверяет это при редактировании', () => {
  const item = create({ description: '', items: ['Кухня'] })
  const edit = { title: item.title, description: '', deadline: '2027-01-03T11:00', priority: item.priority }
  change(manager, 'edit', item.id, edit)
  assert.equal(task(item.id).description, '')
  assert.equal(JSON.parse(task(item.id).checklist_items)[0].text, 'Кухня')
  const plain = create({ description: 'Проверить кухню' })
  assert.throws(() => change(manager, 'edit', plain.id, { ...edit, description: '   ' }), /описание или хотя бы один пункт/)
  assert.throws(() => create({ description: '   ', items: [] }), /описание или хотя бы один пункт/)
  assert.equal(create({ description: 'План', items: ['Бар'] }).description, 'План')
})

test('вложения каждого ответа имеют свой лимит и относятся к своему событию', async () => {
  const { parseMedia } = require(join(directory, 'compiled/operations/media.js'))
  const photo = 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoQABAAAgA0JaQAA3AA/vuUAAA='
  const clip = 'data:video/webm;base64,' + readFileSync(new URL('./fixtures/sp-short.webm', import.meta.url)).toString('base64')
  const files = await parseMedia([photo, photo, photo, clip])
  const item = create({ require_photo: true, require_review: true })
  const operation = (kind, extra = {}) => ({ id: randomUUID(), kind, task: item.id, version: task(item.id).version, comment: 'Проверка', ...extra })
  const edit = operation('edit', { title: item.title, description: item.description, priority: item.priority, deadline: '2027-01-03T11:00' })
  applyOperation(manager, edit, files)
  assert.throws(() => applyOperation(employee, operation('accept'), files), /недоступны/)
  change(employee, 'accept', item.id)
  assert.throws(() => applyOperation(employee, operation('complete'), [files[3]]), /фотография/)
  assert.throws(() => applyOperation(employee, operation('problem'), [files[0], files[0], files[0], files[0]]), /трёх фото/)
  assert.throws(() => applyOperation(employee, operation('problem'), [files[3], files[3]]), /одного видео/)
  for (const [kind, actor] of [['problem', employee], ['complete', employee], ['reject', manager], ['complete', employee], ['approve', manager]]) {
    const reply = operation(kind)
    applyOperation(actor, reply, files)
    applyOperation(actor, reply, files)
    const event = db.prepare('SELECT id FROM task_events WHERE task_id = ? ORDER BY id DESC LIMIT 1').get(item.id)
    assert.equal(snapshot(employee).media.filter(file => file.event_id === event.id).length, 4)
  }
  const visible = snapshot(manager).media.filter(file => file.task_id === item.id)
  assert.equal(visible.length, 24)
  assert.equal(visible.filter(file => file.event_id === null).length, 4)
  assert.equal(snapshot(stranger).media.some(file => file.task_id === item.id), false)
  change(manager, 'delete', item.id)
  assert.equal(db.prepare('SELECT count(*) AS n FROM task_media WHERE task_id = ?').get(item.id).n, 0)
})
