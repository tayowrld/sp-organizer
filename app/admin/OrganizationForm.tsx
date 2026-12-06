'use client'

import { useActionState } from 'react'
import type { QuietHours } from '../operations/quiet-hours'
import { defaultTimeZoneOffset, timeZoneLabel, timeZoneOffsets } from '../dates'
import { saveQuietHours } from './actions'

export default function OrganizationForm({ settings }: { settings: QuietHours }) {
  const [state, action, pending] = useActionState(saveQuietHours, { error: '', success: '' })
  return <form className='person-form' action={action} key={`${settings.quiet_enabled}-${settings.quiet_start}-${settings.quiet_end}-${settings.timezone_offset}`}>
    <label>Часовой пояс<select name='timezone_offset' defaultValue={settings.timezone_offset}>
      {timeZoneOffsets.map(offset => <option key={offset} value={offset}>{offset === defaultTimeZoneOffset ? 'Москва (UTC+3)' : timeZoneLabel(offset)}</option>)}
    </select></label>
    <label className='checkbox-field'><input type='checkbox' name='enabled' defaultChecked={Boolean(settings.quiet_enabled)} /> Тихие часы</label>
    <p className='work-meta'>В конце тихих часов начинается новый рабочий день для чек-листов и возобновляется отправка push-уведомлений. Если тихие часы выключены, чек-листы обновляются в полночь. Время указано в часовом поясе организации.</p>
    <div className='quiet-hours-times'>
      <label>Начало<input type='time' name='start' defaultValue={settings.quiet_start} required /></label>
      <label>Окончание<input type='time' name='end' defaultValue={settings.quiet_end} required /></label>
    </div>
    {state.error && <p className='form-error' role='alert'>{state.error}</p>}
    {state.success && <p className='form-success' role='status'>{state.success}</p>}
    <button type='submit' disabled={pending}>{pending ? 'Сохранение…' : 'Сохранить'}</button>
  </form>
}
