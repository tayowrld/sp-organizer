import { getQuietHours } from '../../operations/quiet-hours'
import { displayStatus } from '../../operations'
import { formatDeadline } from '../../dates'
export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getUser } from '../../auth/actions'
import db from '../../db'
import { getPerson, getDepartment, canAssignTask } from '../../people'
import { IkonsIcon } from '../../components/IkonsIcon'
import check from '@ikions/icons/nodes/check'
import warning from '@ikions/icons/nodes/warning'
import clock from '@ikions/icons/nodes/clock'
import arrowLeft from '@ikions/icons/nodes/arrow-left'
import { List, Plus } from 'lucide-react'
import { assignTaskHref, employeeTasksHref } from '../../work/links'
import TaskPriority from '../../work/TaskPriority'

type Task = {
  id: number
  title: string
  description: string
  deadline: number | string
  status: 'новая' | 'в работе' | 'выполнена' | 'просрочена'
  priority: 'высокий' | 'средний' | 'низкий'
}

type Employee = {
  id: number
  name: string
  role: string
}

export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getUser()
  if (!user) redirect('/login')

  const { id } = await params
  const employeeId = Number(id)

  const employee = db.prepare(`SELECT id, name, role FROM users WHERE id = ? AND ${user.is_superadmin ? '1 = 1' : 'manager_id = ?'}`).get(...(user.is_superadmin ? [employeeId] : [employeeId, user.id])) as Employee | undefined
  if (!employee) redirect('/management')

  const offset = getQuietHours().timezone_offset
  const tasks = db.prepare('SELECT id, title, description, deadline, status, priority FROM tasks WHERE deleted = 0 AND archived = 0 AND initiative = 0 AND assigned_to = ? ORDER BY id DESC').all(employeeId) as Task[]
  tasks.forEach((task, index) => { tasks[index] = displayStatus(task) })

  function StatusBadge({ status }: { status: Task['status'] }) {
    const classes: Record<Task['status'], string> = {
      'новая': 'bg-muted text-muted-foreground',
      'в работе': 'bg-muted text-foreground',
      'выполнена': 'bg-muted text-success',
      'просрочена': 'bg-muted text-danger',
    }
    return (
      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${classes[status]}`}>
        {status === 'выполнена' && <IkonsIcon data={check} variant='filled' size={12} />}
        {status === 'просрочена' && <IkonsIcon data={warning} variant='filled' size={12} />}
        {status}
      </span>
    )
  }

  return (
    <div className='section-page'>
      <Link href='/management' className='flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors w-fit'>
        <IkonsIcon data={arrowLeft} variant='outline' size={16} />
        Назад
      </Link>

      <div className='flex items-center justify-between'>
        <div>
          <h1 className='text-3xl font-extrabold tracking-tight'>{employee.name}</h1>
          <p className='text-sm text-muted-foreground mt-1'>{getDepartment(getPerson(employeeId)!)?.name || 'Отдел не назначен'}</p>
        </div>
        <div className='team-count text-muted-foreground'>
          <IkonsIcon data={clock} variant='outline' size={16} />
          <span>{tasks.length} задач</span>
        </div>
      </div>

      {canAssignTask(user, employeeId) && <nav className='employee-actions' aria-label='Действия с сотрудником'>
        <Link href={assignTaskHref(employeeId)} className='primary-action'><Plus size={17} />Назначить задачу</Link>
        <Link href={employeeTasksHref(employeeId)} className='back-link employee-work-link'><List size={17} />Задачи сотрудника в «Работе»</Link>
      </nav>}

      <div className='employee-tasks'>
        <div className='flex flex-col gap-3'>
          <h2 className='text-lg font-semibold'>Задачи</h2>
          {tasks.map((task) => (
            <div
              key={task.id}
              className='content-card task-card'
            data-state={task.status}
            >
              <div className='flex items-start justify-between gap-4'>
                <h3 className='text-base font-semibold tracking-tight transition-colors'>
                  <Link href={`/work?task=${task.id}`}>{task.title}</Link>
                </h3>
                <StatusBadge status={task.status} />
              </div>
              <p className='text-sm text-muted-foreground leading-relaxed'>{task.description}</p>
              <div className='flex items-center gap-4 text-xs text-muted-foreground'>
                <span>{formatDeadline(task.deadline, offset)}</span>
                <TaskPriority priority={task.priority} />
              </div>
            </div>
          ))}
          {tasks.length === 0 && (
            <div className='rounded-2xl border border-border bg-card p-8 text-center text-muted-foreground'>
              У сотрудника пока нет задач
            </div>
          )}
        </div>

      </div>
    </div>
  )
}
