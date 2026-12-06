'use client'

import { ArrowRight, Bell, BellRing, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronRight, Clock3, History, ImagePlus, List, Pencil, Plus, RefreshCw, Trash2, Users, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react'
import { clearLocal, readLocal, writeLocal, changeQueue, type Pending } from './storage'
import Toast, { type ToastMessage } from '../components/Toast'
import TaskCalendar from './TaskCalendar'
import TaskPriority, { PriorityField } from './TaskPriority'
import { projectTasks } from './projection'
import { taskState } from './task-state'
import { ChecklistFields, ChecklistProgress, WeekdayFields, weekdayLabel, RecipientFields, ResultForm } from './Controls'
import Image from 'next/image'
import MediaFields from './MediaFields'
import { readVideo } from './video'
import { readPhoto } from './photo'
import { assignableEmployee, taskLinkIntent } from './links'
import { defaultTimeZoneOffset, localDateTime, timeZoneLabel } from '../dates'
import type { snapshot, Task } from '../operations'

type Data = Omit<ReturnType<typeof snapshot>, 'tasks' | 'events' | 'acknowledgements' | 'shifts' | 'templates' | 'handovers' | 'notifications'> & {
  tasks: Task[]
  events: { id: number; task_id: number; name: string; action: string; comment: string; has_photo: number; created_at: number }[]
  acknowledgements: { update_id: number; name: string }[]
  shifts: { id: number; title: string; starts_at: number; ends_at: number; owner_id: number; created_by: number; closed_at: number | null }[]
  templates: { weekdays?: number; id: number; title: string; items: string[] | string; time: string; active: number; require_review: number; version: number }[]
  handovers: { id: number; task_id: number; from_id: number; to_id: number; from_name: string; to_name: string; note: string; accepted_at: number | null }[]
  notifications: { id: number; message: string; created_at: number; read_at: number | null }[]
}
const primaryTabs = ['Задачи', 'Смены', 'Объявления']
const moreTabs = ['Передача', 'Отделы', 'История']
const isTaskCreation = (kind: string) => kind === 'create' || kind === 'initiative'
const actionLabels: Record<string, string> = { superadmin: 'Изменить права главного администратора', initiative: 'Создать инициативу', edit: 'Изменить задачу', delete: 'Удалить задачу', requestDelete: 'Попросить удалить', denyDelete: 'Отклонить удаление', reschedule: 'Изменить срок', accept: 'Принять', complete: 'Завершить', checkItem: 'Отметить пункт чек-листа', problem: 'Проблема', approve: 'Подтвердить', reject: 'Вернуть', takeover: 'Принять передачу', handover: 'Передать', delegate: 'Передать без подтверждения', create: 'Создать задачу', ack: 'Ознакомлен', publish: 'Опубликовать', departmentPublishing: 'Изменить право публикации отдела', departmentDelegation: 'Изменить право делегации отдела', departmentAssignment: 'Изменить свободную постановку', departmentTaskIntake: 'Изменить приём задач отделом', quietHours: 'Изменить тихие часы', editNotice: 'Редактировать объявление', template: 'Создать чек-лист', editTemplate: 'Изменить чек-лист', deleteTemplate: 'Удалить чек-лист', deleteNotice: 'Удалить объявление', shift: 'Создать смену', closeShift: 'Закрыть смену', cancelHandover: 'Отменить передачу', toggleTemplate: 'Изменить расписание', read: 'Прочитать' }

function queueSubject(operation: Pending, data: Data, queue: Pending[]) {
  const task = data.tasks.find(task => task.id === operation.task || task.client_id && task.client_id === operation.taskOperation)
  const title = operation.subject || task?.title || operation.title
    || queue.find(item => item.id === operation.taskOperation)?.title
    || data.notices.find(item => item.id === operation.notice)?.title
    || data.templates.find(item => item.id === operation.template)?.title
    || data.shifts.find(item => item.id === operation.shift)?.title
  const id = task?.id ?? Number(operation.task)
  return [title ? `«${title}»` : '', id > 0 ? `№${id}` : ''].filter(Boolean).join(' ')
}

function NoticeFields({ notice }: { notice?: Data['notices'][number] }) {
  return <>
    <label>Заголовок<input name='title' required maxLength={200} defaultValue={notice?.title} /></label>
    <label>Сообщение<textarea name='content' required maxLength={4000} defaultValue={notice?.content} /></label>
    <label>Категория<select name='category' defaultValue={notice?.category}><option>объявление</option><option>срочное</option><option>инструкция</option></select></label>
  </>
}

function NoticeAudience({ departments }: { departments: Data['noticeDepartments'] }) {
  const [specific, setSpecific] = useState(false)
  return <>
    <label>Кому отправить<select name='audience' value={specific ? 'departments' : 'all'} onChange={event => setSpecific(event.target.value === 'departments')}>
      <option value='all'>Всем сотрудникам</option><option value='departments' disabled={!departments.length}>Выбранным отделам</option>
    </select></label>
    {specific && <fieldset className='work-checks'><legend>Выберите один или несколько отделов</legend>{departments.map(department => <label key={department.id}><input type='checkbox' name='notice_department' value={department.id} /> {department.name}</label>)}</fieldset>}
  </>
}

function haptic() {
  if ('vibrate' in navigator) navigator.vibrate(12)
}

function SwipeTaskRow({ task, meta, state, onOpen, onComplete }: { task: Task; meta: string; state: ReturnType<typeof taskState>; onOpen: () => void; onComplete: () => void }) {
  const [offset, setOffset] = useState(0)
  const start = useRef<{ id: number; x: number; y: number } | null>(null)
  const dragging = useRef(false)
  const suppressClick = useRef(false)

  function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    suppressClick.current = false
    if (event.pointerType !== 'touch' || !event.isPrimary) return
    start.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    dragging.current = false
  }

  function onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const touch = start.current
    if (event.pointerType !== 'touch' || touch?.id !== event.pointerId) return
    const x = event.clientX - touch.x
    const y = event.clientY - touch.y
    if (!dragging.current) {
      if (Math.abs(x) < 8 || Math.abs(y) > Math.abs(x)) return
      dragging.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    setOffset(Math.max(-104, Math.min(128, x)))
  }

  function onPointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    const touch = start.current
    if (event.pointerType !== 'touch' || touch?.id !== event.pointerId) return
    start.current = null
    if (!dragging.current) return
    const distance = event.clientX - touch.x
    dragging.current = false
    suppressClick.current = true
    if (distance > 84) {
      haptic()
      setOffset(128)
      window.setTimeout(() => { onComplete(); setOffset(0) }, 180)
    } else if (distance < -64) setOffset(-96)
    else setOffset(0)
  }

  return <div className='work-task-swipe'>
    <div className='swipe-complete' aria-hidden='true'><Check size={20} />{task.checklist?.some(item => !item.checked) ? 'Пункты' : 'Готово'}</div>
    <div className='swipe-more'><button type='button' tabIndex={offset < 0 ? 0 : -1} onClick={() => { setOffset(0); onOpen() }}>Подробнее<ArrowRight size={16} /></button></div>
    <button className='work-task-summary' style={{ transform: `translate3d(${offset}px, 0, 0)` }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={event => { if (start.current?.id !== event.pointerId) return; start.current = null; dragging.current = false; setOffset(0) }} onClick={event => { if (event.detail && suppressClick.current) { suppressClick.current = false; return } setOffset(0); onOpen() }}>
      <span className={task.workflow === 'выполнена' ? 'task-check completed' : 'task-check'} aria-hidden='true'>{task.workflow === 'выполнена' && <Check size={14} />}</span>
      <span className='work-summary-content'><TaskPriority priority={task.priority} /><span className='work-summary-top'><strong>{task.title}</strong></span><span className='work-summary-meta'>{meta}</span>{task.checklist?.length ? <ChecklistProgress items={task.checklist} /> : <span className='work-summary-description'>{task.description}</span>}</span>
      <span className={state === 'просрочена' ? 'work-row-status urgent' : 'work-row-status'} data-task-state={state} title={state === 'просрочена' ? `${task.workflow} · Просрочена` : task.workflow}><i /><span>{task.workflow}</span></span>
    </button>
  </div>
}

function SwipeNotification({ id, message, createdAt, read, onRead, onHide }: { id: number; message: string; createdAt: string; read: boolean; onRead: () => void; onHide: (id: number) => void }) {
  const [offset, setOffset] = useState(0)
  const start = useRef<{ id: number; x: number; y: number } | null>(null)
  const dragging = useRef(false)
  const suppressClick = useRef(false)

  function onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const touch = start.current
    if (event.pointerType !== 'touch' || touch?.id !== event.pointerId) return
    const x = event.clientX - touch.x
    const y = event.clientY - touch.y
    if (!dragging.current) {
      if (Math.abs(x) < 8 || Math.abs(y) > Math.abs(x)) return
      dragging.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    setOffset(Math.max(-120, Math.min(0, x)))
  }

  function onPointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    const touch = start.current
    if (event.pointerType !== 'touch' || touch?.id !== event.pointerId) return
    start.current = null
    if (!dragging.current) return
    const distance = event.clientX - touch.x
    dragging.current = false
    suppressClick.current = true
    if (distance < -68) {
      haptic()
      setOffset(-120)
      window.setTimeout(() => onHide(id), 180)
    } else setOffset(0)
  }

  return <div className={read ? 'notification-swipe read' : 'notification-swipe unread'}>
    <div className='notification-hide' aria-hidden='true'>Скрыть</div>
    <button className='notification-content' style={{ transform: `translate3d(${offset}px, 0, 0)` }} aria-label={read ? message : `${message}. Отметить прочитанным`} onPointerDown={event => { suppressClick.current = false; if (event.pointerType !== 'touch' || !event.isPrimary) return; start.current = { id: event.pointerId, x: event.clientX, y: event.clientY }; dragging.current = false }} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={event => { if (start.current?.id !== event.pointerId) return; start.current = null; dragging.current = false; setOffset(0) }} onClick={event => { if (event.detail && suppressClick.current) { suppressClick.current = false; return } if (!read) onRead() }}>
      <span className='notification-dot' aria-hidden='true' /><span className='notification-text'><span className='notification-message'>{message}</span><small>{createdAt}</small></span>
    </button>
  </div>
}

export default function Workspace() {
  const [serverData, setData] = useState<Data | null>(null)
  const [tab, setTab] = useState('Задачи')
  const [view, setView] = useState('Список')
  const [selectedTask, setSelectedTask] = useState<number | string | null>(null)
  const [message, setMessage] = useState('Загрузка…')
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const [pending, setPending] = useState<Pending[]>([])
  const [busy, setBusy] = useState(false)
  const [compression, setCompression] = useState('')
  const [sessionExpired, setSessionExpired] = useState(false)
  const [queueError, setQueueError] = useState<{ id: string; message: string } | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [createKind, setCreateKind] = useState<'create' | 'initiative'>('initiative')
  const [createEmployee, setCreateEmployee] = useState<number | null>(null)
  const [employeeFilter, setEmployeeFilter] = useState<number | null>(null)
  const [departmentMenu, setDepartmentMenu] = useState(false)
  const [hiddenNotifications, setHiddenNotifications] = useState<number[]>([])
  const [pull, setPull] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [filter, setFilter] = useState('active')
  const [department, setDepartment] = useState('')
  const [now, setNow] = useState(0)
  const saveLock = useRef(false)
  const syncing = useRef(false)
  const syncAgain = useRef(false)
  const sending = useRef<string | null>(null)
  const lastRejected = useRef<string | null>(null)
  const state = useRef<Data | null>(null)
  const pullStart = useRef<{ x: number; y: number } | null>(null)

  const sync = useCallback(async (afterSave = false) => {
    if (syncing.current) {
      if (afterSave) syncAgain.current = true
      return
    }
    syncing.current = true
    const checkSession = (response: Response) => {
      if (response.status !== 401) return
      setSessionExpired(true)
      throw new Error('Сессия закончилась. Войдите снова.')
    }
    const fetchSnapshot = async () => {
      const response = await fetch('/api/work', { cache: 'no-store' })
      checkSession(response)
      if (!response.ok) throw new Error('Сервер временно недоступен')
      return await response.json() as Data
    }
    try {
      do {
        syncAgain.current = false
        try {
          let next = await fetchSnapshot()
          setSessionExpired(false)
          const previous = state.current
          if (previous && previous.user.id !== next.user.id) {
            await clearLocal()
            setCreateOpen(false)
            setCreateEmployee(null)
            setEmployeeFilter(null)
            setSelectedTask(null)
          }
          const queue = await readLocal<Pending[]>('queue') || []
          const accepted = new Set<string>()
          let created = 0
          let rejected: { id: string; message: string } | null = null
          for (const operation of queue) {
            if (operation.userId !== next.user.id) break
            sending.current = operation.id
            const queued = await readLocal<Pending[]>('queue')
            if (!queued?.some(item => item.id === operation.id)) continue
            const payload = { ...operation }
            if (payload.timeZoneOffset === undefined && ('deadline' in payload || payload.kind === 'shift')) payload.timeZoneOffset = defaultTimeZoneOffset
            delete payload.subject
            delete payload.queuedAt
            if (typeof payload.photo === 'string' && /^data:image\/(jpeg|png);base64,/.test(payload.photo)) {
              payload.photo = await readPhoto(await (await fetch(payload.photo)).blob())
            }
            const response = await fetch('/api/work', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
            checkSession(response)
            if (!response.ok) {
              const result = await response.json().catch(() => ({})) as { error?: string }
              const reason = result.error || (response.status === 413 ? 'Вложения превышают размер запроса' : 'Сервер не смог сохранить действие')
              rejected = { id: operation.id, message: `${reason} (HTTP ${response.status})` }
              break
            }
            accepted.add(operation.id)
            if (isTaskCreation(operation.kind)) created++
          }
          if (accepted.size) {
            const updated = await fetchSnapshot()
            if (updated.user.id !== next.user.id) { syncAgain.current = true; continue }
            next = updated
          }
          await writeLocal('snapshot', next)
          const remaining = accepted.size ? await changeQueue(items => items.filter(item => !accepted.has(item.id))) : await readLocal<Pending[]>('queue') || []
          state.current = next
          setData(next)
          setPending(remaining)
          setQueueError(rejected)
          await writeLocal('queueError', rejected)
          setNow(Date.now())
          const offered = queue.find(item => accepted.has(item.id) && item.kind === 'handover')
          if (rejected && rejected.id !== lastRejected.current) {
            lastRejected.current = rejected.id
            const failed = queue.find(item => item.id === rejected.id)!
            setToast({ message: [actionLabels[failed.kind], queueSubject(failed, next, queue), rejected.message].filter(Boolean).join(' · '), tone: 'error' })
          } else if (offered) setToast({ message: `Передача предложена. Ожидается ответ: ${next.people.find(person => person.id === Number(offered.employee))?.name ?? 'получатель'}`, tone: 'success' })
          else if (created) setToast({ message: created === 1 ? 'Задача успешно создана' : 'Задачи успешно созданы', tone: 'success' })
        } catch (error) {
          if (!state.current) setMessage(!navigator.onLine ? 'Нет сети и сохранённых данных.' : error instanceof Error ? error.message : 'Не удалось загрузить данные.')
        } finally { sending.current = null }
      } while (syncAgain.current)
    } finally { syncing.current = false }
  }, [])

  useEffect(() => {
    let mounted = true
    async function start() {
      try {
        const cached = await readLocal<Data>('snapshot')
        if (!mounted) return
        const params = new URLSearchParams(window.location.search)
        const intent = taskLinkIntent(params)
        if (params.get('tab') === 'announcements') setTab('Объявления')
        if (params.get('tab') === 'departments') setTab('Отделы')
        if (params.get('tab') === 'notifications') setTab('Уведомления')
        if (params.get('view') === 'calendar') setView('Календарь')
        if (intent.create) {
          setCreateKind('create')
          setCreateEmployee(intent.employee)
          setCreateOpen(true)
        } else if (intent.employee !== null) {
          setEmployeeFilter(intent.employee)
          setFilter('all')
        }
        if (params.has('task')) setSelectedTask(Number(params.get('task')))
        if (cached) { state.current = cached; setData(cached) }
        setQueueError(await readLocal<{ id: string; message: string }>('queueError') ?? null)
        setPending(await readLocal<Pending[]>('queue') || [])
        await sync()
      } catch {
        const error = 'Хранилище устройства недоступно. Разрешите сохранение данных в браузере.'
        setMessage(error)
        setToast({ message: error, tone: 'error' })
      }
    }
    void start()
    const timer = setInterval(() => { if (document.visibilityState === 'visible') { setNow(Date.now()); void sync() } }, 15000)
    const online = () => { void sync() }
    const focus = () => { if (document.visibilityState === 'visible') void sync() }
    const workerMessage = (event: MessageEvent) => {
      if (event.data?.type === 'work-refresh') void sync()
    }
    window.addEventListener('online', online)
    window.addEventListener('focus', focus)
    document.addEventListener('visibilitychange', focus)
    navigator.serviceWorker?.addEventListener('message', workerMessage)
    return () => {
      mounted = false
      clearInterval(timer)
      window.removeEventListener('online', online)
      window.removeEventListener('focus', focus)
      document.removeEventListener('visibilitychange', focus)
      navigator.serviceWorker?.removeEventListener('message', workerMessage)
    }
  }, [sync])

  useEffect(() => {
    if (selectedTask === null && !createOpen) return
    const overflow = document.body.style.overflow
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') { setSelectedTask(null); setCreateOpen(false) } }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', close)
    return () => { document.body.style.overflow = overflow; window.removeEventListener('keydown', close) }
  }, [createOpen, selectedTask])

  async function submit(kind: string, form: FormData, extra: Record<string, unknown> = {}) {
    const userId = state.current?.user.id
    if (userId === undefined || saveLock.current) return
    saveLock.current = true
    setBusy(true)
    try {
      const fields: Record<string, unknown> = Object.fromEntries(form.entries())
      if (kind === 'publish') {
        const departmentIds = form.getAll('notice_department')
        fields.departmentIds = fields.audience === 'departments' ? departmentIds : null
        delete fields.audience
        delete fields.notice_department
      }
      if (isTaskCreation(kind) || kind === 'template' || kind === 'editTemplate') {
        const items = form.getAll('checklist_item').map(item => String(item).trim())
        fields.items = isTaskCreation(kind) ? items.filter(Boolean) : items
        delete fields.checklist_item
      }
      const targetTask = data?.tasks.find(task => task.id === extra.task)
      if ((isTaskCreation(kind) || kind === 'edit') && !String(fields.description ?? '').trim()) {
        const items = kind === 'edit' ? targetTask?.checklist : fields.items
        if (!Array.isArray(items) || !items.length) throw new Error('Добавьте описание или хотя бы один пункт')
      }
      if (kind === 'template' || kind === 'editTemplate') {
        fields.weekdays = form.getAll('weekday').reduce<number>((mask, day) => mask | Number(day), 0)
        if (!fields.weekdays) throw new Error('Выберите хотя бы один день недели')
        delete fields.weekday
      }
      const file = form.get('photo')
      delete fields.photo
      delete fields.action
      if (file instanceof File && file.size) fields.photo = await readPhoto(file)
      delete fields.media_file
      const media: string[] = []
      for (const selected of form.getAll('media_file')) {
        if (!(selected instanceof File)) continue
        if (selected.type.startsWith('video/')) {
          setCompression('Подготовка видео…')
          media.push(await readVideo(selected, percent => setCompression(`Сжатие видео · ${percent}%`)))
        } else {
          setCompression('Сжатие фотографии…')
          media.push(await readPhoto(selected))
        }
      }
      if (media.length) fields.media = media
      if (state.current?.user.id !== userId) return
      const timeZoneOffset = fields.deadline !== undefined || kind === 'shift' ? serverData?.timeZoneOffset ?? defaultTimeZoneOffset : undefined
      const subject = targetTask?.title ?? data?.notices.find(item => item.id === extra.notice)?.title
        ?? data?.templates.find(item => item.id === extra.template)?.title ?? data?.shifts.find(item => item.id === extra.shift)?.title
      const operation: Pending = {
        ...fields, ...extra, timeZoneOffset, subject, id: crypto.randomUUID(), kind, userId,
        ...(targetTask && targetTask.id < 0 ? { taskOperation: targetTask.client_id } : {}),
      }
      setPending(await changeQueue(queue => [...queue, { ...operation, queuedAt: Date.now() }]))
      if (isTaskCreation(kind)) {
        setCreateOpen(false)
        setToast(navigator.onLine ? null : { message: 'Задача сохранена на устройстве' })
      }
      if (navigator.onLine) void sync(true)
    } catch (error) {
      setToast({ message: error instanceof DOMException ? 'Не удалось сохранить действие. Проверьте доступное место и разрешения браузера.' : error instanceof Error ? error.message : 'Не удалось сохранить действие на устройстве', tone: 'error' })
    } finally { saveLock.current = false; setBusy(false); setCompression('') }
  }

  async function removePending(id: string) {
    if (sending.current === id) return
    setPending(await changeQueue(queue => queue.filter(item => item.id !== id)))
    if (queueError?.id === id) { setQueueError(null); await writeLocal('queueError', null) }
    if (navigator.onLine) void sync(true)
    setToast({ message: 'Действие удалено из очереди. Можно повторить его с актуальными данными.' })
  }

  const data = serverData ? { ...serverData, tasks: projectTasks(serverData.tasks, pending, serverData.user.id) } : null

  async function enablePush() {
    try {
      if (!data?.pushKey) throw new Error('Уведомления ещё не настроены на сервере')
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('Браузер не поддерживает push. На iPhone откройте установленное приложение с экрана «Домой».')
      if (await Notification.requestPermission() !== 'granted') throw new Error('Разрешите уведомления в настройках браузера')
      const registration = await navigator.serviceWorker.ready
      const key = Uint8Array.from(atob(data.pushKey.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))
      const subscription = await registration.pushManager.getSubscription() || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      const response = await fetch('/api/work', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'subscribe', userId: data.user.id, subscription: subscription.toJSON() }) })
      if (!response.ok) throw new Error('Не удалось сохранить подписку')
      setToast({ message: 'Push-уведомления включены' })
    } catch (error) { setToast({ message: error instanceof Error ? error.message : 'Не удалось включить уведомления', tone: 'error' }) }
  }

  const send = (kind: string, extra: Record<string, unknown>) => void submit(kind, new FormData(), extra)
  if (!data) return <div className='section-page'><h1>Рабочая смена</h1><p role='status'>{message}</p><a href='/login'>Войти в аккаунт</a><button onClick={() => void sync()}>Повторить загрузку</button></div>
  const offset = data.timeZoneOffset ?? defaultTimeZoneOffset
  const zone = timeZoneLabel(offset)
  const date = (value: number | string) => typeof value === 'number' ? new Date(value + offset * 60000).toLocaleString('ru-RU', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) : value
  const manager = data.user.manager
  const canCreateForOthers = manager || data.people.some(person => person.taskAssignable ?? person.assignable)
  const activeCreateKind = canCreateForOthers ? createKind : 'initiative'
  const names = (id: number) => data.people.find(person => person.id === id)?.name || `Сотрудник №${id}`
  const currentTime = now || data.generatedAt
  const stateOf = (task: Task) => taskState(task, currentTime)
  const overdue = (task: Task) => stateOf(task) === 'просрочена'
  const filteredEmployee = assignableEmployee(data.people, employeeFilter)
  const shownTasks = data.tasks.filter(task => (!filteredEmployee || !task.initiative && task.claimed && task.assigned_to === filteredEmployee.id) && (!department || task.department_id === Number(department) || data.people.find(person => person.id === task.assigned_to)?.department === Number(department)) && (filter === 'all' || filter === 'mine' && task.claimed && task.assigned_to === data.user.id || filter === 'overdue' && overdue(task) || filter === 'review' && task.workflow === 'на проверке' || filter === 'active' && (task.workflow !== 'выполнена' || pending.some(item => item.task === task.id))))
  const unread = data.notifications.filter(item => !item.read_at).length
  const selected = selectedTask === null ? null : data.tasks.find(task => task.id === selectedTask || task.client_id === selectedTask)
  const openTask = (id: number) => setSelectedTask(data.tasks.find(task => task.id === id)?.client_id ?? id)

  function reminderField(value: number | null = null) {
    return <label>Уведомить заранее<select name='reminder_hours' defaultValue={value ?? 'previous-day'}><option value='previous-day'>Накануне в 12:00</option>{[0, 1, 4, 12, 24, 48, 72, 168, ...(value !== null ? [value] : [])].filter((hours, index, all) => all.indexOf(hours) === index).sort((a, b) => a - b).map(hours => <option key={hours} value={hours}>{hours === 0 ? 'В момент срока' : `За ${hours} ч`}</option>)}</select><small>Повтор каждые 4 ч до завершения</small></label>
  }

  function openCreate() {
    setCreateKind(canCreateForOthers ? 'create' : 'initiative')
    setCreateEmployee(filteredEmployee?.id ?? null)
    setCreateOpen(true)
  }

  function completeFromSwipe(task: Task) {
    const canComplete = task.claimed && task.assigned_to === data!.user.id && ['в работе', 'проблема'].includes(task.workflow) && !task.require_comment && !task.require_photo && !task.checklist?.some(item => !item.checked)
    if (canComplete) send('complete', { task: task.id, version: task.version, action: 'complete' })
    else openTask(task.id)
  }

  async function refreshByPull() {
    setRefreshing(true)
    haptic()
    try { await sync() }
    finally { setRefreshing(false); setPull(0) }
  }

  function onPullStart(event: ReactTouchEvent<HTMLDivElement>) {
    pullStart.current = window.scrollY <= 0 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null
  }

  function onPullMove(event: ReactTouchEvent<HTMLDivElement>) {
    if (pullStart.current === null || busy) return
    const x = event.touches[0].clientX - pullStart.current.x
    const y = event.touches[0].clientY - pullStart.current.y
    if (Math.abs(x) > Math.abs(y)) { pullStart.current = null; setPull(0); return }
    if (y > 0) setPull(Math.min(88, y * .45))
  }

  function onPullEnd() {
    if (pull > 52 && !busy) void refreshByPull()
    else setPull(0)
    pullStart.current = null
  }

  function taskSummary(task: Task) {
    const departmentName = task.department_id ? data!.departments.find(item => item.id === task.department_id)?.name : ''
    return <SwipeTaskRow key={task.client_id ?? task.id} task={task} state={stateOf(task)} meta={`${date(task.deadline)} · ${task.claimed ? names(task.assigned_to) : departmentName || 'Без исполнителя'}`} onOpen={() => openTask(task.id)} onComplete={() => completeFromSwipe(task)} />
  }

  function taskCard(task: Task, inline = false) {
    const owner = task.claimed && task.assigned_to === data!.user.id
    const reviewer = task.assigned_to !== data!.user.id && (data!.user.is_superadmin || task.created_by === data!.user.id || data!.people.find(person => person.id === task.assigned_to)?.assignable)
    const waiting = data!.handovers.find(item => item.task_id === task.id && !item.accepted_at)
    const taskPending = pending.filter(item => item.task === task.id || item.taskOperation && item.taskOperation === task.client_id)
    const queuedOffer = taskPending.find(item => item.kind === 'handover')
    const canTransfer = owner && !task.initiative && task.workflow !== 'выполнена' && !waiting && !queuedOffer
    const department = data!.people.find(person => person.id === data!.user.id)?.department
    const delegationTargets = canTransfer && data!.user.can_delegate_freely && department != null ? data!.people.filter(person => person.department === department && person.id !== data!.user.id) : []
    const queued = task.id < 0 || taskPending.length > 0
    const editable = task.created_by === data!.user.id
    const events = data!.events.filter(event => event.task_id === task.id)
    const photos = events.filter(event => event.has_photo)
    const media = (data!.media ?? []).filter(file => file.task_id === task.id)
    const availablePhotos = Math.max(0, 3 - media.filter(file => file.mime === 'image/webp').length - photos.filter(event => event.action === 'Задача создана').length)
    const availableVideos = Number(!media.some(file => file.mime === 'video/webm'))
    return <article className='work-task-detail' key={task.client_id ?? task.id}>
      <div className='work-heading'><div className='work-task-title'><span className='work-task-mark'><CheckCircle2 size={19} /></span><h2 id={inline ? undefined : 'task-dialog-title'}>{task.title}</h2></div><span className={overdue(task) ? 'work-status urgent' : 'work-status'}>{task.workflow}{overdue(task) ? ' · Просрочена' : ''}</span></div>
      <p className='work-meta'>{task.initiative ? 'Личная инициатива' : `Поручение · ${names(task.created_by)}`}{task.id > 0 && ` · №${task.id}`}</p>
      {task.description && <p className='work-description'>{task.description}</p>}
      {task.checklist && task.checklist.length > 0 && <fieldset className='task-checklist' disabled={busy || !owner || !['в работе', 'проблема'].includes(task.workflow)}>
        <legend>Пункты чек-листа</legend>
        <ChecklistProgress items={task.checklist} />
        {task.checklist.map((item, index) => <label key={index}><input type='checkbox' checked={item.checked} onChange={event => send('checkItem', { task: task.id, version: task.version, index, checked: event.target.checked })} /><span>{item.text}</span></label>)}
        {owner && task.workflow === 'новая' && <small>Примите задачу, чтобы отмечать пункты.</small>}
        {owner && ['в работе', 'проблема'].includes(task.workflow) && task.checklist.some(item => !item.checked) && <small>Чтобы завершить задачу, отметьте все пункты.</small>}
      </fieldset>}
      <div className='work-facts'><span><Clock3 size={15} />{date(task.deadline)}</span><TaskPriority priority={task.priority} /><span>{[data!.departments.find(item => item.id === task.department_id)?.name, task.claimed ? names(task.assigned_to) : 'Без ответственного'].filter(Boolean).join(' · ')}</span></div>
      {task.require_comment || task.require_photo || task.require_review ? <p className='work-requirements'>Для результата: {[task.require_comment && 'комментарий', task.require_photo && 'фотография', task.require_review && 'проверка результата'].filter(Boolean).join(', ')}</p> : null}
      {queued && <p className='work-queued' role='status'>Изменения ещё не отправлены</p>}
      {typeof task.deadline === 'string' && <p role='alert'>Руководителю нужно указать точную дату для расчёта просрочки.</p>}
      {media.length > 0 && <div className='task-media' aria-label='Вложения задачи'>{media.map(file => file.mime === 'video/webm'
        ? <video key={file.id} src={`/api/media/${file.id}`} controls playsInline preload='metadata' aria-label='Видео задачи' />
        : <a key={file.id} href={`/api/media/${file.id}`} target='_blank' rel='noreferrer'><Image unoptimized width={84} height={84} src={`/api/media/${file.id}`} loading='lazy' alt='Фотография задачи' /></a>)}</div>}
      {photos.length > 0 && <div className='work-attachments' aria-label='Фотографии задачи'>{photos.map(event => <a href={`/api/photos/${event.id}`} target='_blank' rel='noreferrer' key={event.id}><Image unoptimized width={160} height={120} src={`/api/photos/${event.id}`} alt={event.action} loading='lazy' /><span><ImagePlus size={14} />{event.action}</span></a>)}</div>}
      <div className='work-detail-columns'>
        <aside className='work-history'><h3><History size={17} />История <span>{events.length}</span></h3>{events.map(event => <div className='work-event' key={event.id}><b>{event.action}</b><p>{event.name} · {date(event.created_at)}</p>{event.comment && <p>{event.comment}</p>}{event.has_photo ? <a href={`/api/photos/${event.id}`} target='_blank' rel='noreferrer'>Открыть фотографию</a> : null}</div>)}{!events.length && <p>Записей пока нет.</p>}</aside>
        <div className='work-task-actions'><fieldset disabled={busy}>
          {task.workflow === 'новая' && (owner || !task.claimed && data!.departments.some(item => item.id === task.department_id)) ? <button className='work-main-action' onClick={() => send('accept', { task: task.id, version: task.version })}>Принять в работу<ArrowRight size={17} /></button> : null}
          {(owner && task.workflow !== 'выполнена' && !(task.checklist?.length && task.workflow === 'новая') || reviewer && task.workflow === 'на проверке') ? <section className='work-result-panel'><h3>{reviewer && task.workflow === 'на проверке' ? 'Проверка результата' : 'Результат или проблема'}</h3><ResultForm task={task} owner={Boolean(owner)} reviewer={Boolean(reviewer)} busy={busy} onSubmit={submit} /></section> : null}
          {editable && <details key={task.version}><summary>Изменить задачу</summary><form className='work-form' onSubmit={event => { event.preventDefault(); void submit('edit', new FormData(event.currentTarget), { task: task.id, version: task.version }) }}><label>Название<input name='title' required maxLength={200} defaultValue={task.title} /></label><label>Описание<textarea name='description' required={!task.checklist?.length} maxLength={4000} defaultValue={task.description} /></label><label>Срок ({zone})<input type='datetime-local' name='deadline' required key={offset} defaultValue={typeof task.deadline === 'number' ? localDateTime(task.deadline, offset).slice(0, 16) : ''} /></label>{reminderField(task.reminder_hours)}<PriorityField priority={task.priority} /><MediaFields photos={availablePhotos} videos={availableVideos} /><button>Сохранить задачу</button></form></details>}
          {editable && <details><summary>Перенести срок</summary><form className='work-form' action={form => submit('reschedule', form, { task: task.id, version: task.version })}><label>Новый срок ({zone})<input type='datetime-local' name='deadline' required /></label><label>Причина<textarea name='comment' required /></label><button>Сохранить срок</button></form></details>}
          {Boolean(task.deletion_requested) && <div className='work-handover'><p>Запрошено удаление. Причина указана в истории.</p>{editable && <form className='work-form' action={form => submit('denyDelete', form, { task: task.id, version: task.version })}><label>Причина отказа<textarea name='comment' required /></label><button>Отклонить запрос</button></form>}</div>}
          {owner && !editable && !task.deletion_requested && <details><summary>Попросить автора удалить</summary><form className='work-form' action={form => submit('requestDelete', form, { task: task.id, version: task.version })}><label>Причина<textarea name='comment' required maxLength={4000} /></label><button>Отправить запрос</button></form></details>}
          {delegationTargets.length > 0 && <details><summary>Передать без подтверждения</summary><form className='work-form' action={form => submit('delegate', form, { task: task.id, version: task.version })}><label>Новый ответственный<select name='employee' required defaultValue=''><option value=''>Выберите сотрудника отдела</option>{delegationTargets.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><label>Что осталось сделать<textarea name='comment' required maxLength={4000} /></label><button>Передать задачу</button></form></details>}
          {canTransfer && data!.people.some(person => person.handoverEligible) ? <details><summary>Передать ответственность</summary><form className='work-form' action={form => submit('handover', form, { task: task.id, version: task.version })}><label>Кто принимает<select name='employee' required defaultValue=''><option value=''>Выберите сотрудника</option>{data!.people.filter(person => person.handoverEligible).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><label>Что произошло и что осталось сделать<textarea name='comment' required maxLength={4000} /></label><button>Предложить передачу</button></form></details> : null}
          {queuedOffer && <p role='status'>Предложение передачи для {names(Number(queuedOffer.employee))} в очереди.</p>}
          {waiting && <div className='work-handover'><p>{waiting.from_name} → {waiting.to_name}</p><p>{waiting.note}</p><p>Ответственность остаётся у передающего до принятия.</p>{waiting.to_id === data!.user.id && <button onClick={() => send('takeover', { task: task.id, version: task.version })}>Принимаю ответственность</button>}{owner ? <button className='secondary' onClick={() => send('cancelHandover', { task: task.id, version: task.version })}>Отменить передачу</button> : null}</div>}
          {editable && <details className='work-danger'><summary>Удалить задачу</summary><p>Задача исчезнет из рабочих списков.</p><button className='secondary' onClick={() => { if (window.confirm('Удалить задачу?')) send('delete', { task: task.id, version: task.version }) }}>Подтвердить удаление</button></details>}
        </fieldset></div>
      </div>
    </article>
  }

  const requirements = <div className='work-checks'><label><input type='checkbox' name='require_comment' /> Нужен комментарий</label><label><input type='checkbox' name='require_photo' /> Нужна фотография</label><label><input type='checkbox' name='require_review' /> Проверка результата</label></div>

  return <div key={data.user.id} className='section-page work-page' onTouchStart={onPullStart} onTouchMove={onPullMove} onTouchEnd={onPullEnd} onTouchCancel={onPullEnd}>
    {(pull > 0 || refreshing) && <div className={refreshing ? 'work-pull refreshing' : 'work-pull'} role='status' style={{ opacity: refreshing ? 1 : Math.min(1, pull / 40), transform: `translateX(-50%) translateY(${refreshing ? 0 : Math.max(-20, pull - 48)}px)` }}><RefreshCw size={15} /><span>{refreshing ? 'Обновляем…' : pull > 52 ? 'Отпустите для обновления' : 'Потяните для обновления'}</span></div>}
    <header className='work-hero'><div><h1>Работа команды</h1></div><div className='work-hero-count'><strong>{data.tasks.filter(task => task.workflow !== 'выполнена').length}</strong><span>открытых</span></div><div className='work-hero-actions'><button className='icon-button work-refresh' onClick={() => void sync()} aria-label='Обновить данные'><RefreshCw size={18} /></button><button className={tab === 'Уведомления' ? 'icon-button selected' : 'icon-button'} aria-pressed={tab === 'Уведомления'} aria-label={`Уведомления${unread ? `: ${unread} непрочитанных` : ''}`} onClick={() => setTab('Уведомления')}><Bell size={20} />{unread > 0 && <span>{unread}</span>}</button></div></header>
    <nav className='work-tabs' aria-label='Разделы работы'>{primaryTabs.map(item => <button aria-pressed={tab === item} className={tab === item ? 'selected' : ''} key={item} onClick={() => setTab(item)}>{item}</button>)}<select aria-label='Другие разделы' className={moreTabs.includes(tab) ? 'selected' : ''} value={moreTabs.includes(tab) ? tab : ''} onChange={event => { if (event.target.value) setTab(event.target.value) }}><option value=''>Ещё</option>{moreTabs.map(item => <option key={item}>{item}</option>)}</select></nav>
    {tab === 'Задачи' && <>
      <div className='work-section-heading'><div><h2>Задачи <span>{shownTasks.length}</span></h2></div><div className='view-switch' aria-label='Вид задач'><button className={view === 'Список' ? 'selected' : ''} aria-pressed={view === 'Список'} onClick={() => setView('Список')}><List size={17} /><span>Список</span></button><button className={view === 'Календарь' ? 'selected' : ''} aria-pressed={view === 'Календарь'} onClick={() => setView('Календарь')}><CalendarDays size={17} /><span>Календарь</span></button></div></div>
      <div className='work-filters'><div className='filter-chips' aria-label='Фильтр задач'>{[{ value: 'active', label: 'Незавершённые' }, { value: 'mine', label: 'Мои' }, { value: 'overdue', label: 'Просроченные' }, { value: 'review', label: 'На проверке' }, { value: 'all', label: 'Все' }].map(item => <button key={item.value} className={filter === item.value ? 'filter-chip selected' : 'filter-chip'} aria-pressed={filter === item.value} onClick={() => setFilter(item.value)}>{item.label}</button>)}</div><div className='department-filter'><button className={department ? 'filter-chip selected' : 'filter-chip'} aria-expanded={departmentMenu} onClick={() => setDepartmentMenu(!departmentMenu)} onContextMenu={event => { event.preventDefault(); haptic(); setDepartmentMenu(true) }}>{department ? data.departments.find(item => item.id === Number(department))?.name : 'Все отделы'}<ChevronDown size={14} /></button>{departmentMenu && <><button className='menu-dismiss' aria-label='Закрыть выбор отдела' onClick={() => setDepartmentMenu(false)} /><div className='filter-menu'><button className={!department ? 'selected' : ''} onClick={() => { setDepartment(''); setDepartmentMenu(false) }}>Все отделы</button>{data.departments.map(item => <button className={department === String(item.id) ? 'selected' : ''} key={item.id} onClick={() => { setDepartment(String(item.id)); setDepartmentMenu(false) }}>{item.name}</button>)}</div></>}</div></div>
      {filteredEmployee && <div><button type='button' className='filter-chip selected' onClick={() => setEmployeeFilter(null)} aria-label={`Сбросить фильтр по сотруднику: ${filteredEmployee.name}`}><Users size={15} />{filteredEmployee.name}<X size={15} /></button></div>}
      {view === 'Календарь' ? <TaskCalendar tasks={shownTasks} today={currentTime} offset={offset} onSelect={openTask} renderTask={task => taskCard(task, true)} /> : data.user.is_superadmin ? [...data.departments, { id: 0, name: 'Без отдела / Личные инициативы', assignable: false }].map(group => {
        const tasks = shownTasks.filter(task => (task.initiative ? 0 : task.department_id || data.people.find(person => person.id === task.assigned_to)?.department || 0) === group.id)
        return tasks.length ? <section className='work-task-group' key={group.id}><h2>{group.name}<span>{tasks.length}</span></h2><div className='work-task-list'>{tasks.map(taskSummary)}</div></section> : null
      }) : <div className='work-task-list'>{shownTasks.map(taskSummary)}</div>}{!shownTasks.length && <div className='work-empty'><CheckCircle2 size={28} /><h3>Нет задач по этому фильтру</h3><button onClick={openCreate}><Plus size={17} />Создать задачу</button></div>}
    </>}
    {tab === 'Задачи' && shownTasks.length > 0 && <button className='work-fab' onClick={openCreate} aria-label='Создать задачу'><Plus size={23} /><span>Новая задача</span></button>}
    {tab === 'Смены' && <>
      {manager && <details className='content-card work-create'><summary><Plus size={17} />Запланировать смену</summary><form className='work-form' action={form => submit('shift', form)}><fieldset disabled={busy}><label>Название<input name='title' required maxLength={200} placeholder='Утренняя смена' /></label><label>Ответственный<select name='employee' required><option value=''>Выберите</option>{data.people.filter(person => person.assignable).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><label>Начало ({zone})<input name='start' type='datetime-local' required /></label><label>Окончание ({zone})<input name='end' type='datetime-local' required /></label><button>Создать смену</button></fieldset></form></details>}
      <div className='work-card-grid'>{data.shifts.map(shift => <article key={shift.id} className='content-card'><div className='card-title-row'><h2>{shift.title}</h2><span className='work-status'>{shift.closed_at ? 'Закрыта' : 'Открыта'}</span></div><p className='card-meta'><span><Clock3 size={14} />{date(shift.starts_at)} — {date(shift.ends_at)}</span><span><Users size={14} />{names(shift.owner_id)}</span></p>{data.tasks.filter(task => task.shift_id === shift.id).map(task => <button className='secondary work-linked-task' key={task.client_id ?? task.id} onClick={() => openTask(task.id)}>{task.title}<ChevronRight size={15} /></button>)}{!shift.closed_at && (data.user.is_superadmin || shift.owner_id === data.user.id || shift.created_by === data.user.id) && <button disabled={busy} onClick={() => send('closeShift', { shift: shift.id })}>Закрыть смену</button>}</article>)}</div>
      {!data.shifts.length && <p>Смены ещё не запланированы.</p>}
      {manager && <details className='content-card work-create'><summary><Plus size={17} />Чек-лист по расписанию</summary><form className='work-form' action={form => submit('template', form)}><fieldset disabled={busy}><RecipientFields people={data.people} departments={data.departments} /><label>Название<input name='title' required placeholder='Открытие зала / Подготовка кухни / Уборка / Закрытие' maxLength={200} pattern={String.raw`.*\S.*`} title='Введите название процедуры' /></label><ChecklistFields /><WeekdayFields /><label>До ({zone})<input name='time' type='time' required /></label><label><input type='checkbox' name='require_review' /> Проверка руководителем</label><button>Сохранить чек-лист</button></fieldset></form></details>}
      {data.templates.map(template => {
        const items = Array.isArray(template.items) ? template.items : template.items.split('\n').filter(Boolean)
        const queued = pending.some(item => item.template === template.id)
        return <article className='content-card' key={template.id}>
          <div className='card-title-row'><h2>{template.title}</h2><span className='work-status'>{template.active ? 'Включён' : 'Приостановлен'}</span></div>
          <p className='card-meta'><span><Clock3 size={14} />{weekdayLabel(template.weekdays)} · до {template.time}</span></p>
          <ol className='checklist-template-items'>{items.map((item, index) => <li key={index}>{item}</li>)}</ol>
          {queued && <p className='work-meta' role='status'>Изменения в очереди</p>}
          {!queued && <details key={template.version}>
            <summary>Изменить чек-лист</summary>
            <form className='work-form' action={form => submit('editTemplate', form, { template: template.id, version: template.version })}>
              <fieldset disabled={busy}>
                <label>Название<input name='title' defaultValue={template.title} required maxLength={200} pattern={String.raw`.*\S.*`} /></label>
                <ChecklistFields initial={items.length ? items : ['']} /><WeekdayFields mask={template.weekdays} />
                <label>До ({zone})<input name='time' type='time' defaultValue={template.time} required /></label>
                <label><input type='checkbox' name='require_review' defaultChecked={Boolean(template.require_review)} /> Проверка руководителем</label>
                <button>Сохранить изменения</button>
              </fieldset>
            </form>
          </details>}
          <div className='work-actions'>
            <button type='button' disabled={busy || queued} className='secondary' onClick={() => send('toggleTemplate', { template: template.id })}>{template.active ? 'Приостановить' : 'Возобновить'}</button>
            <button type='button' disabled={busy || queued} className='icon-button' title='Удалить чек-лист' aria-label='Удалить чек-лист' onClick={() => { if (window.confirm('Удалить чек-лист по расписанию? Уже созданные задачи останутся.')) send('deleteTemplate', { template: template.id, version: template.version }) }}><Trash2 size={16} /></button>
          </div>
        </article>
      })}
    </>}
    {tab === 'Передача' && <><div className='work-section-heading'><div><h2>Передача задач</h2></div></div><p className='work-section-description'>Откройте задачу и выберите нового ответственного. При свободной делегации внутри отдела подтверждение не требуется. Обычную передачу получатель должен принять.</p><div className='work-task-list'>{data.tasks.filter(task => task.workflow !== 'выполнена').map(taskSummary)}</div>{!data.tasks.some(task => task.workflow !== 'выполнена') && <p>Незавершённых задач нет.</p>}</>}
    {tab === 'Объявления' && <>
      {data.user.can_publish_notices && <details className='content-card work-create'><summary><Plus size={17} />Опубликовать объявление</summary><form className='work-form' onSubmit={event => {
        const form = new FormData(event.currentTarget)
        if (form.get('audience') !== 'departments' || form.has('notice_department')) return
        event.preventDefault()
        setToast({ message: 'Выберите хотя бы один отдел', tone: 'error' })
      }} action={form => submit('publish', form)}><fieldset disabled={busy}><NoticeFields /><NoticeAudience departments={data.noticeDepartments ?? []} /><button>Опубликовать</button></fieldset></form></details>}
      <div className='work-card-grid'>{data.notices.map(notice => {
        const editingPending = pending.some(item => (item.kind === 'editNotice' || item.kind === 'deleteNotice') && item.notice === notice.id)
        return <article key={notice.id} className='content-card'>
          <div className='notice-meta'><span>{notice.category}</span><span>{notice.department_ids?.length ? 'Выбранным отделам' : 'Всем сотрудникам'}</span></div>
          <h2>{notice.title}</h2>
          <p className='work-description'>{notice.content}</p>
          {notice.can_ack !== 0 && <button disabled={busy || Boolean(notice.acknowledged) || pending.some(item => item.kind === 'ack' && item.notice === notice.id)} onClick={() => send('ack', { notice: notice.id })}>{notice.acknowledged ? 'Вы ознакомлены' : 'Ознакомлен'}</button>}
          <div className='notice-actions'>
          {notice.can_see_acknowledgements && <details><summary className='notice-read-summary' title='Кто ознакомился' aria-label={`Ознакомились: ${notice.read_count}`}><Users size={16} aria-hidden='true' /><span>{notice.read_count}</span></summary>{notice.read_count === 0 && <p className='work-meta'>Пока никто не ознакомился.</p>}{data.acknowledgements.filter(item => item.update_id === notice.id).map((item, index) => <p key={index}>{item.name}</p>)}</details>}
          {notice.can_edit && !editingPending && <details key={notice.version}>
            <summary className='notice-edit-summary' title='Редактировать объявление' aria-label='Редактировать объявление'><Pencil size={16} aria-hidden='true' /></summary>
            <form className='work-form' action={form => submit('editNotice', form, { notice: notice.id, version: notice.version })}>
              <fieldset disabled={busy}><NoticeFields notice={notice} /><button>Сохранить</button></fieldset>
            </form>
          </details>}
          {notice.can_edit && !editingPending && <button type='button' className='icon-button notice-delete' title='Удалить объявление' aria-label='Удалить объявление' disabled={busy} onClick={() => { if (window.confirm('Удалить объявление для всех получателей?')) send('deleteNotice', { notice: notice.id, version: notice.version }) }}><Trash2 size={16} /></button>}
          </div>
          {editingPending && <p className='work-meta' role='status'>Изменения ещё не отправлены</p>}
        </article>
      })}</div>
    </>}
    {tab === 'Отделы' && <><div className='work-section-heading'><div><h2>Отделы</h2></div></div><div className='work-card-grid'>{data.departments.map(item => {
      const tasks = data.tasks.filter(task => task.department_id === item.id || data.people.find(person => person.id === task.assigned_to)?.department === item.id)
      return <article key={item.id} className='content-card'><h2>{item.name}</h2><dl className='department-stats'>{[['Открыто', tasks.filter(task => task.workflow !== 'выполнена').length], ['Просрочено', tasks.filter(overdue).length], ['На проверке', tasks.filter(task => task.workflow === 'на проверке').length], ['Выполнено', tasks.filter(task => task.workflow === 'выполнена').length]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><p className='card-meta'><span><Users size={14} />{data.people.filter(person => person.department === item.id).map(person => person.name).join(', ') || 'Сотрудники не назначены'}</span></p><button className='secondary compact-action' onClick={() => { setDepartment(String(item.id)); setFilter('all'); setTab('Задачи') }}>Задачи отдела<ChevronRight size={15} /></button></article>
    })}</div>{!data.departments.length && <p>Отдел не назначен. Обратитесь к администратору.</p>}</>}
    {tab === 'История' && <><div className='work-section-heading'><div><h2>Журнал изменений</h2></div></div><div className='work-activity'>{data.activity.map(event => <article key={event.id}><span>{actionLabels[event.kind] || 'Изменение срока'}</span><p>{event.name}</p><small>{date(event.created_at)}</small></article>)}</div>{!data.activity.length && <p>Изменений пока нет.</p>}</>}
    {tab === 'Уведомления' && <><div className='work-section-heading'><div><h2>Уведомления</h2></div><button className='secondary compact-action' disabled={busy} onClick={() => void enablePush()} title='Включить push-уведомления'><BellRing size={16} />Включить</button></div><div className='notification-list'>{data.notifications.filter(item => !hiddenNotifications.includes(item.id)).map(item => <SwipeNotification key={item.id} id={item.id} message={item.message} createdAt={date(item.created_at)} read={Boolean(item.read_at)} onRead={() => send('read', { notification: item.id })} onHide={id => setHiddenNotifications(items => [...items, id])} />)}</div>{(!data.notifications.length || data.notifications.every(item => hiddenNotifications.includes(item.id))) && <div className='notification-empty'><Bell size={26} /><span>Нет уведомлений</span></div>}</>}
    {sessionExpired && <p className='form-error'>Сессия закончилась. <a href='/login'>Войти снова</a></p>}
    {pending.length > 0 && <section className='work-bottom' aria-label='Очередь синхронизации'><details key={queueError?.id ?? 'pending'} open={Boolean(queueError)} id='sync-queue' className='content-card work-queue'><summary>{queueError ? 'Не удалось отправить изменения' : 'Неотправленные изменения'} <span>{pending.length}</span></summary>{pending.map(operation => <div key={operation.id} className='work-heading'><div><span>{actionLabels[operation.kind] || 'Действие'}{' '}{queueSubject(operation, data, pending)}</span>{operation.queuedAt && <small className='work-meta'> · {date(operation.queuedAt)}</small>}{queueError?.id === operation.id
      ? <p className='form-error'>{queueError.message}. Действие осталось на устройстве.</p>
      : queueError && <p className='work-meta'>Ожидает отправки предыдущего действия.</p>}</div><button disabled={busy} className='secondary' onClick={() => void removePending(operation.id)}>Убрать из очереди</button></div>)}</details></section>}
    {createOpen && <div className='task-dialog-backdrop' onMouseDown={event => { if (event.target === event.currentTarget) setCreateOpen(false) }}>
      <section className='task-dialog create-dialog' role='dialog' aria-modal='true' aria-labelledby='create-dialog-title'>
        <span className='sheet-handle' aria-hidden='true' /><button className='task-dialog-close icon-button' aria-label='Закрыть создание задачи' onClick={() => setCreateOpen(false)}><X size={21} /></button>
        <div className='work-section-heading'><div><h2 id='create-dialog-title'>Новая задача</h2></div></div>
        {canCreateForOthers && <div className='segmented-control create-kind' aria-label='Тип задачи'><button type='button' className={activeCreateKind === 'initiative' ? 'selected' : ''} aria-pressed={activeCreateKind === 'initiative'} onClick={() => setCreateKind('initiative')}>Личная инициатива</button><button type='button' className={activeCreateKind === 'create' ? 'selected' : ''} aria-pressed={activeCreateKind === 'create'} onClick={() => setCreateKind('create')}>Назначить задачу</button></div>}
        {activeCreateKind === 'initiative' && <p className='create-intro'>Видна только вам.</p>}
        <form key={activeCreateKind} className='work-form' onSubmit={event => { event.preventDefault(); void submit(activeCreateKind, new FormData(event.currentTarget)) }}><fieldset disabled={busy}>
          {activeCreateKind === 'create' && <RecipientFields people={data.people} departments={data.departments} employee={createEmployee} task />}
          <label className='create-full'>Название<input name='title' required maxLength={200} /></label>
          <label>Описание<textarea name='description' maxLength={4000} /><small>Заполните описание или добавьте хотя бы один пункт.</small></label>
          <ChecklistFields optional />
          <label>Срок ({zone})<input name='deadline' type='datetime-local' required /></label>
          {reminderField()}
          <PriorityField />
          {activeCreateKind === 'create' && <label>Смена<select name='shift'><option value=''>Без смены</option>{data.shifts.filter(shift => !shift.closed_at && (data.user.is_superadmin || shift.created_by === data.user.id || shift.owner_id === data.user.id)).map(shift => <option key={shift.id} value={shift.id}>{shift.title} · {date(shift.starts_at)}</option>)}</select></label>}
          <MediaFields />{activeCreateKind === 'create' && requirements}<button type='submit'>{activeCreateKind === 'initiative' ? 'Создать инициативу' : 'Назначить задачу'}</button>
        </fieldset></form>
      </section>
    </div>}
    {selected && <div className='task-dialog-backdrop' onMouseDown={event => { if (event.target === event.currentTarget) setSelectedTask(null) }}><section className='task-dialog' role='dialog' aria-modal='true' aria-labelledby='task-dialog-title'><span className='sheet-handle' aria-hidden='true' /><button className='task-dialog-close icon-button' aria-label='Закрыть задачу' onClick={() => setSelectedTask(null)}><X size={21} /></button>{taskCard(selected)}</section></div>}
    {compression && <div className='work-toast' role='status'>{compression}</div>}
    <Toast value={toast} onDismiss={setToast}>{pending.length > 0 && <button className='secondary' onClick={() => { setSelectedTask(null); setCreateOpen(false); const queue = document.querySelector<HTMLDetailsElement>('#sync-queue'); if (queue) { queue.open = true; queue.scrollIntoView({ behavior: 'smooth' }) } setToast(null) }}>Очередь</button>}</Toast>
  </div>
}
