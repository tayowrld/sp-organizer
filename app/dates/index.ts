export const defaultTimeZoneOffset = 180

export const timeZoneOffsets = [
  ...Array.from({ length: 27 }, (_, index) => (index - 12) * 60),
  -570, -210, 210, 270, 330, 345, 390, 525, 570, 630, 765, 825,
].sort((a, b) => a - b)

export function timeZoneLabel(offset: number) {
  const hours = Math.floor(Math.abs(offset) / 60)
  const minutes = Math.abs(offset) % 60
  return offset ? `UTC${offset < 0 ? '−' : '+'}${hours}${minutes ? `:${minutes}` : ''}` : 'UTC'
}

export function localDateTime(value: number, offset = defaultTimeZoneOffset) {
  return new Date(value + offset * 60000).toISOString()
}

export function parseDeadline(value: unknown, offset = defaultTimeZoneOffset): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const time = Date.parse(`${value}:00Z`) - offset * 60000
  return Number.isFinite(time) && localDateTime(time, offset).slice(0, 16) === value ? time : null
}

export function formatDeadline(value: number | string, offset = defaultTimeZoneOffset): string {
  if (typeof value === 'string') return value
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
  }).format(new Date(value + offset * 60000))
}
