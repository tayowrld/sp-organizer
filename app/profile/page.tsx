export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { getUser } from '../auth/actions'
import { getDepartment } from '../people'
import ThemeSettings from '../components/ThemeSettings'

export default async function ProfilePage() {
  const user = await getUser()
  if (!user) redirect('/login')

  return (
    <div className='section-page section-page-narrow'>
      <h1>Профиль</h1>
      <div className='content-card profile-card'>
        <div className='employee-heading'>
          <span className='employee-avatar'>{user.name.charAt(0)}</span>
          <div><h2>{user.name}</h2><p>{user.email}</p></div>
        </div>
        <dl className='profile-facts'>
          <div><dt>Роль</dt><dd>{user.is_superadmin ? 'Главный администратор' : user.is_admin ? 'Администратор' : 'Сотрудник'}</dd></div>
          <div><dt>Отдел</dt><dd>{getDepartment(user)?.name || 'Не назначен'}</dd></div>
        </dl>
      </div>
      <ThemeSettings />
    </div>
  )
}
