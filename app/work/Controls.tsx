'use client'

import MediaAttachments from '../components/MediaAttachments'
import { hasCapturedPhoto } from '../components/MediaAttachments/form'
import { Plus, X } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Task } from '../operations'

type Person = { id: number; name: string; assignable: boolean; department: number | null }
type Department = { id: number; name: string; assignable: boolean }

export function RecipientFields({ people, departments, employee = null, task = false }: { people: (Person & { taskAssignable?: boolean })[]; departments: Department[]; employee?: number | null; task?: boolean }) {
  const [target, setTarget] = useState<'employee' | 'department'>('employee')
  const [department, setDepartment] = useState('')
  const assignableDepartments = departments.filter(item => item.assignable)
  const forDepartment = target === 'department' && assignableDepartments.length > 0
  const assignable = people.filter(person => forDepartment ? person.assignable && person.department === Number(department) : (task ? person.taskAssignable ?? person.assignable : person.assignable))
  return <div className='recipient-fields'>
    {assignableDepartments.length > 0 && <div className='segmented-control' aria-label='Кому назначить'>
      <button type='button' className={target === 'employee' ? 'selected' : ''} aria-pressed={target === 'employee'} onClick={() => { setTarget('employee'); setDepartment('') }}>Сотруднику</button>
      <button type='button' className={target === 'department' ? 'selected' : ''} aria-pressed={target === 'department'} onClick={() => setTarget('department')}>Отделу</button>
    </div>}
    {forDepartment && <label>Отдел<select name='department' required value={department} onChange={event => setDepartment(event.target.value)}><option value=''>Выберите отдел</option>{assignableDepartments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
    <label>{forDepartment ? 'Ответственный в отделе' : 'Сотрудник'}<select name='employee' required={!forDepartment} defaultValue={forDepartment ? '' : assignable.find(person => person.id === employee)?.id ?? ''} key={`${forDepartment}-${department}`}><option value=''>{forDepartment ? 'Ответственный примет задачу сам' : 'Выберите сотрудника'}</option>{assignable.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select>{forDepartment && <small>Можно назначить конкретного человека — задача останется задачей отдела.</small>}</label>
  </div>
}

export function ChecklistFields({ optional = false, initial = optional ? [] : [''] }: { optional?: boolean; initial?: string[] }) {
  const [rows, setRows] = useState(() => initial.map((_, index) => index))
  const nextId = useRef(initial.length)
  const focusRow = useRef<number | null>(null)
  return <div className='checklist-fields create-full'>
    {rows.length > 0 && <strong>Пункты чек-листа</strong>}
    {rows.map((id, index) => <div className='checklist-field' key={id}>
      <input name='checklist_item' defaultValue={initial[id] ?? ''} aria-label={`Пункт ${index + 1}`} placeholder={`Пункт ${index + 1}`} maxLength={4000} pattern={optional ? undefined : String.raw`.*\S.*`} title='Введите текст пункта' required={!optional} ref={input => {
        if (input && focusRow.current === id) { input.focus(); focusRow.current = null }
      }} />
      <button type='button' className='icon-button' aria-label={`Удалить пункт ${index + 1}`} disabled={!optional && rows.length === 1} onClick={() => setRows(rows.filter(row => row !== id))}><X size={17} /></button>
    </div>)}
    <button type='button' className='secondary' disabled={rows.length >= 30} onClick={() => {
      const id = nextId.current++
      focusRow.current = id
      setRows([...rows, id])
    }}><Plus size={16} /> Добавить пункт</button>
  </div>
}

const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

export function weekdayLabel(mask = 127) {
  return mask === 127 ? 'Ежедневно' : weekdays.filter((_, day) => mask & (1 << day)).join(', ')
}

export function WeekdayFields({ mask = 127 }: { mask?: number }) {
  return <div className='weekday-fields create-full' role='group' aria-label='Дни недели'>
    <strong>Дни недели</strong><div>{weekdays.map((label, day) => <label key={day}>
      <input type='checkbox' name='weekday' value={1 << day} defaultChecked={Boolean(mask & (1 << day))} />{label}
    </label>)}</div>
  </div>
}

export function ChecklistProgress({ items }: { items: NonNullable<Task['checklist']> }) {
  const done = items.filter(item => item.checked).length
  const percent = items.length ? Math.round(done / items.length * 100) : 0
  return <span className='checklist-progress' role='progressbar' aria-label='Выполнение чек-листа' aria-valuenow={percent} aria-valuetext={`${done} из ${items.length}, ${percent}%`}>
    <span className='checklist-progress-track'><span className='checklist-progress-fill' style={{ width: `${percent}%` }} /></span>
    <span className='checklist-progress-count'>{done}/{items.length}</span>
  </span>
}

export function ResultForm({ task, owner, reviewer, busy, onSubmit }: { task: Task; owner: boolean; reviewer: boolean; busy: boolean; onSubmit: (kind: string, form: FormData, extra: Record<string, unknown>, onQueued: () => void) => Promise<void> }) {
  const [error, setError] = useState('')
  const [action, setAction] = useState('')
  const complete = action === 'complete'
  return <form className='work-form' onSubmit={async event => {
    event.preventDefault()
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    const element = event.currentTarget
    const form = new FormData(element)
    const kind = submitter?.value || ''
    form.set('action', kind)
    const comment = String(form.get('comment') || '').trim()
    const problem = kind === 'complete' && task.require_comment && !comment ? 'Добавьте комментарий о результате' : kind === 'complete' && task.require_photo && !hasCapturedPhoto(form) ? 'Прикрепите фотографию результата' : ['problem', 'reject'].includes(kind) && !comment ? kind === 'problem' ? 'Опишите, что именно мешает выполнить задачу' : 'Укажите, что нужно исправить' : ''
    setError(problem)
    if (problem) return
    await onSubmit(kind, form, { task: task.id, version: task.version }, () => { element.reset(); setAction('') })
  }}>
    <label>Комментарий<textarea name='comment' maxLength={4000} aria-required={complete && Boolean(task.require_comment) || ['problem', 'reject'].includes(action)} placeholder='Результат, проблема или необходимые исправления' onChange={() => setError('')} /></label>
    <MediaAttachments onChange={() => setError('')} />
    {error && <p className='form-error' role='alert'>{error}</p>}
    <div className='work-actions'>
      {owner && ['в работе', 'проблема'].includes(task.workflow) ? <button name='action' value='complete' disabled={busy || task.checklist?.some(item => !item.checked)} onClick={() => setAction('complete')}>Завершить задачу</button> : null}
      {owner && ['новая', 'в работе', 'проблема'].includes(task.workflow) ? <button name='action' value='problem' className='secondary' disabled={busy} onClick={() => setAction('problem')}>Сообщить о проблеме</button> : null}
      {reviewer && task.workflow === 'на проверке' ? <><button name='action' value='approve' disabled={busy} onClick={() => setAction('approve')}>Подтвердить результат</button><button name='action' value='reject' className='secondary' disabled={busy} onClick={() => setAction('reject')}>Вернуть на доработку</button></> : null}
    </div>
  </form>
}
