'use client'

import { ChevronDown } from 'lucide-react'
import Toast, { type ToastMessage } from '../components/Toast'
import { useActionState, useState } from 'react'
import { createDepartment, saveDepartmentSetting } from './actions'
import type { Department as DepartmentIdentity } from '../people'

type Department = DepartmentIdentity & { can_publish_notices: number; can_delegate_freely: number }

function DepartmentSwitch({ department, kind, label, enabled, notify }: { department: Department; kind: 'departmentPublishing' | 'departmentDelegation' | 'departmentTaskIntake' | 'departmentAssignment'; label: string; enabled: boolean; notify: (value: ToastMessage) => void }) {
  const [, action, pending] = useActionState(async (previous: { error: string; success: string }, data: FormData) => {
    const result = await saveDepartmentSetting(previous, data)
    notify({ message: result.error || `${label} · ${result.success}`, tone: result.error ? 'error' : 'success' })
    return result
  }, { error: '', success: '' })
  return <form action={action} className='department-row'>
    <input type='hidden' name='department' value={department.id} />
    <input type='hidden' name='kind' value={kind} />
    <input type='hidden' name='enabled' value={enabled ? '0' : '1'} />
    <span>{label}</span>
    <button className='switch' type='submit' role='switch' aria-checked={enabled} disabled={pending} aria-label={`${department.name}: ${label}`} />
  </form>
}

export function DepartmentSettings({ department }: { department: Department }) {
  const [toast, setToast] = useState<ToastMessage | null>(null)
  return <><details className='department-card'>
    <summary className='admin-disclosure'><strong>{department.name}</strong><ChevronDown className='person-chevron' size={16} aria-hidden='true' /></summary>
    <DepartmentSwitch notify={setToast} department={department} kind='departmentPublishing' label='Публикация объявлений' enabled={Boolean(department.can_publish_notices)} />
    <DepartmentSwitch notify={setToast} department={department} kind='departmentDelegation' label='Свободная делегация' enabled={Boolean(department.can_delegate_freely)} />
    <DepartmentSwitch notify={setToast} department={department} kind='departmentAssignment' label='Свободная постановка' enabled={Boolean(department.can_assign_within)} />
    <DepartmentSwitch notify={setToast} department={department} kind='departmentTaskIntake' label='Задачи от всех сотрудников' enabled={Boolean(department.accepts_tasks_from_anyone)} />
  </details><Toast value={toast} onDismiss={setToast} /></>
}

export default function DepartmentForm() {
  const [state, action, pending] = useActionState(createDepartment, { error: '', success: '' })
  return <form action={action} className='person-form'><label>Название отдела<input name='name' required maxLength={100} placeholder='Например, кухня' /></label>{state.error && <p role='alert' className='form-error'>{state.error}</p>}{state.success && <p role='status' className='form-success'>{state.success}</p>}<button type='submit' disabled={pending}>{pending ? 'Сохранение…' : 'Добавить отдел'}</button></form>
}
