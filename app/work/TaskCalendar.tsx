'use client'

import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import type { Task } from '../operations'
import { taskState } from './task-state'
import TaskPriority from './TaskPriority'
import { localDateTime } from '../dates'

const dayLabel = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'full', timeZone: 'UTC' })
const dayHeading = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const weekday = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', timeZone: 'UTC' })
const wideCalendar = '(min-width: 960px)'

export default function TaskCalendar({ tasks, today, offset, onSelect, renderTask }: { tasks: Task[]; today: number; offset: number; onSelect: (id: number) => void; renderTask: (task: Task) => ReactNode }) {
  const [month, setMonth] = useState<number | null>(null)
  const [day, setDay] = useState<string | null>(null)
  const [openDay, setOpenDay] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const dayButton = useRef<HTMLButtonElement>(null)
  const dayKey = (value: number) => localDateTime(value, offset).slice(0, 10)
  const clock = (value: number) => localDateTime(value, offset).slice(11, 16)
  const todayKey = dayKey(today)
  const activeDay = day ?? todayKey
  const date = new Date(`${activeDay}T00:00:00Z`)
  const current = new Date(`${todayKey}T00:00:00Z`)
  const first = new Date(month ?? Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), 1))
  const start = first.getTime() - ((first.getUTCDay() + 6) % 7) * 86400000
  const groups = new Map<string, (Task & { deadline: number })[]>()
  for (const task of tasks) {
    if (typeof task.deadline !== 'number' || !Number.isFinite(task.deadline)) continue
    const key = dayKey(task.deadline)
    const items = groups.get(key) ?? []
    items.push({ ...task, deadline: task.deadline })
    groups.set(key, items)
  }
  for (const items of groups.values()) items.sort((a, b) => a.deadline - b.deadline || a.id - b.id)
  const agenda = groups.get(activeDay) ?? []

  function changeMonth(step: number) {
    const next = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + step, 1))
    setMonth(next.getTime())
    setDay(next.toISOString().slice(0, 10))
    setExpanded(null)
  }

  return <section className={`task-calendar${openDay ? ' calendar-day-open' : ''}`} aria-label='Календарь задач'>
    <div className='calendar-month'>
      <header><div><h2>{first.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h2></div><div className='work-actions'><button className='secondary icon-button' onClick={() => changeMonth(-1)} aria-label='Предыдущий месяц'><ChevronLeft size={18} /></button><button className='secondary' onClick={() => { setMonth(null); setDay(todayKey); setExpanded(null) }}>Сегодня</button><button className='secondary icon-button' onClick={() => changeMonth(1)} aria-label='Следующий месяц'><ChevronRight size={18} /></button></div></header>
      <div className='calendar-grid'>
        {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(label => <div className='calendar-weekday' key={label}>{label}</div>)}
        {Array.from({ length: 42 }, (_, index) => {
          const cell = new Date(start + index * 86400000)
          const key = cell.toISOString().slice(0, 10)
          const items = groups.get(key) ?? []
          return <button type='button' key={key} data-date={key} ref={key === activeDay ? dayButton : null} className={`calendar-day ${cell.getUTCMonth() !== first.getUTCMonth() ? 'outside' : ''} ${items.length ? 'has-tasks' : ''}`} aria-current={key === todayKey ? 'date' : undefined} aria-pressed={key === activeDay} aria-label={`${dayLabel.format(cell)}${items.length ? `, задач: ${items.length}` : ', нет задач'}`} onClick={() => {
            setDay(key)
            setOpenDay(true)
            setExpanded(null)
            if (!window.matchMedia(wideCalendar).matches) requestAnimationFrame(() => heading.current?.focus())
          }}>
            <span className='calendar-day-top'><time dateTime={key}>{cell.getUTCDate()}</time>{items.length > 0 && <span className='calendar-count' aria-hidden='true'>{items.length}</span>}</span>
            <span className='calendar-day-tasks' aria-hidden='true'>{items.slice(0, 2).map(task => <span key={task.id} className='calendar-task' data-task-state={taskState(task, today)}><span>{task.title}</span><small>{clock(task.deadline)}</small></span>)}{items.length > 2 && <span className='calendar-more'>Ещё {items.length - 2}</span>}</span>
          </button>
        })}
      </div>
      {tasks.some(task => typeof task.deadline !== 'number') && <p className='calendar-hint'>Задачи с текстовым сроком доступны в списке.</p>}
    </div>
    <section className='calendar-agenda' aria-labelledby='calendar-day-title'>
      <button type='button' className='secondary calendar-back' onClick={() => { setOpenDay(false); requestAnimationFrame(() => dayButton.current?.focus()) }}><ArrowLeft size={16} /> К месяцу</button>
      <div className='calendar-agenda-head'><span className='calendar-agenda-icon'><CalendarDays size={21} /></span><div><p>{weekday.format(date)}{activeDay === todayKey ? ' · Сегодня' : ''}</p><h3 id='calendar-day-title' tabIndex={-1} ref={heading}>{dayHeading.format(date)}</h3></div></div>
      {agenda.length ? <ul className='calendar-agenda-list'>{agenda.map(task => {
        const state = taskState(task, today)
        const isExpanded = expanded === task.id
        return <li key={task.client_id ?? task.id}>
          <button type='button' className='calendar-agenda-task' data-task-state={state} data-expanded={isExpanded} onClick={() => {
            if (window.matchMedia(wideCalendar).matches) setExpanded(isExpanded ? null : task.id)
            else onSelect(task.id)
          }}><time dateTime={new Date(task.deadline).toISOString()}>{clock(task.deadline)}</time><span><TaskPriority priority={task.priority} /><strong>{task.title}</strong><small>{state === 'просрочена' ? 'Просрочена' : task.workflow}{task.checklist?.length ? ` · ${task.checklist.filter(item => item.checked).length}/${task.checklist.length}` : ''}</small></span><ChevronRight size={16} /></button>
          {isExpanded && <div className='calendar-inline-task'>{renderTask(task)}</div>}
        </li>
      })}</ul> : <p className='calendar-agenda-empty'>На этот день задач нет.</p>}
    </section>
  </section>
}
