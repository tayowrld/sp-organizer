import db from '../db'
import { localDateTime } from '../dates'

export type QuietHours = { quiet_enabled: number; quiet_start: string; quiet_end: string; timezone_offset: number }

export function isClockTime(value: unknown): value is string {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
}

export function getQuietHours() {
  return db.prepare('SELECT quiet_enabled, quiet_start, quiet_end, timezone_offset FROM organization_settings WHERE id = 1').get() as QuietHours
}

export function pushLifetime(settings: QuietHours, now = Date.now()) {
  const { quiet_enabled, quiet_start, quiet_end, timezone_offset } = settings
  if (!quiet_enabled) return 3600
  const clock = localDateTime(now, timezone_offset).slice(11, 19)
  const time = clock.slice(0, 5)
  if (quiet_start < quiet_end ? time >= quiet_start && time < quiet_end : time >= quiet_start || time < quiet_end) return null
  const [hours, minutes, seconds] = clock.split(':').map(Number)
  const [startHour, startMinute] = quiet_start.split(':').map(Number)
  const untilStart = ((startHour * 60 + startMinute - hours * 60 - minutes + 1440) % 1440) * 60 - seconds
  return Math.min(3600, Math.max(0, Math.floor(untilStart - ((now % 1000 + 1000) % 1000) / 1000)))
}
