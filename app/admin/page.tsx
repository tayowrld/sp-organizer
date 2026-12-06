import Link from 'next/link'
import { ArrowRight, Building2, ChevronDown, UserRound, Users } from 'lucide-react'
import { redirect } from 'next/navigation'
import { getUser } from '../auth/actions'
import db from '../db'
import { canManagePerson, getDepartment, type Department, type Person } from '../people'
import PersonForm from './PersonForm'
import DepartmentForm, { DepartmentSettings } from './DepartmentForm'
import OrganizationForm from './OrganizationForm'
import { getQuietHours } from '../operations/quiet-hours'

export const dynamic = 'force-dynamic'

export default async function AdminPage() {
  const user = await getUser()
  if (!user) redirect('/login')
  if (!(user.is_admin || user.is_superadmin)) redirect('/')
  const people = db.prepare(`SELECT id, name, email, manager_id, is_admin, is_superadmin, is_active, department_id FROM users ${user.is_superadmin ? '' : 'WHERE manager_id = ?'} ORDER BY is_active DESC, name`).all(...(user.is_superadmin ? [] : [user.id])) as Person[]
  const departments = db.prepare('SELECT id, name, can_publish_notices, can_delegate_freely, can_assign_within, accepts_tasks_from_anyone FROM departments ORDER BY name').all() as (Department & { can_publish_notices: number; can_delegate_freely: number })[]
  const managers = user.is_superadmin ? people.filter(person => person.is_active).map(({ id, name }) => ({ id, name })) : []
  const groups = user.is_superadmin ? [...departments.map(department => ({ name: department.name, people: people.filter(person => getDepartment(person)?.id === department.id) })), { name: 'Без отдела', people: people.filter(person => !getDepartment(person)) }] : [{ name: 'Моя команда', people }]
  return <div className='section-page'>
    <div className='admin-heading'><div><h1>Пользователи</h1></div><a href='#new-person' className='primary-action admin-add'>Добавить</a></div>
    <div className='admin-layout'>
      <details className='content-card people-disclosure'>
        <summary className='admin-disclosure'>Список пользователей<ChevronDown className='person-chevron' size={16} aria-hidden='true' /></summary>
        <div className='people-list'>{groups.map(group => <section key={group.name}><h2>{group.name} · {group.people.length}</h2>{group.people.map(person => <details className='content-card person-card' key={person.id}><summary><span className='employee-avatar' aria-hidden='true'>{person.name.charAt(0)}</span><span><strong>{person.name}</strong><small>{person.email}</small></span><span className={person.is_active ? 'person-access' : 'person-access inactive'}>{!person.is_active ? 'Отключён' : person.is_superadmin ? 'Главный админ' : person.is_admin ? 'Админ' : 'Сотрудник'}</span><ChevronDown className='person-chevron' size={16} aria-hidden='true' /></summary><div className='person-details'><span title='Руководитель'><UserRound size={14} />{people.find(manager => manager.id === person.manager_id)?.name || (person.manager_id === user.id ? user.name : 'Без руководителя')}</span><span title='Отдел'><Building2 size={14} />{getDepartment(person)?.name || 'Без отдела'}</span><span title='Сотрудников в подчинении'><Users size={14} />{people.filter(employee => employee.manager_id === person.id).length}</span><Link href={`/management/${person.id}`}>Задачи<ArrowRight size={14} /></Link></div>{canManagePerson(user, person) ? <PersonForm person={person} managers={managers} superadmin={Boolean(user.is_superadmin)} departments={departments} /> : <p className='person-details'>{person.id === user.id ? 'Ваш аккаунт.' : 'Изменение этого аккаунта недоступно.'}</p>}</details>)}</section>)}{people.length === 0 && <div className='content-card'>В вашей команде пока нет пользователей. Добавьте первого сотрудника.</div>}
        </div>
      </details>
      <aside className='content-card admin-create'>
        <details className='new-person-disclosure'>
          <summary className='admin-disclosure'>Новый пользователь<ChevronDown className='person-chevron' size={16} aria-hidden='true' /></summary>
          <div id='new-person'><PersonForm managers={managers} superadmin={Boolean(user.is_superadmin)} departments={departments} /></div>
        </details>
        {Boolean(user.is_superadmin) && <details className='department-section'>
          <summary className='admin-disclosure'>Отделы<ChevronDown className='person-chevron' size={16} aria-hidden='true' /></summary>
          {departments.length > 0 && <ul className='department-list'>{departments.map(department => <li key={department.id}><DepartmentSettings department={department} /></li>)}</ul>}
          <DepartmentForm />
        </details>}
        {Boolean(user.is_superadmin) && <details className='department-section'>
          <summary className='admin-disclosure'>Организация<ChevronDown className='person-chevron' size={16} aria-hidden='true' /></summary>
          <OrganizationForm settings={getQuietHours()} />
        </details>}
      </aside>
    </div>
  </div>
}
