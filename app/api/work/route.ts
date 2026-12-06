import { getUser } from '../../auth/actions'
import { mediaKinds, parseMedia } from '../../operations/media'
import db from '../../db'
import { applyOperation, runRecurring, snapshot, WorkError, type Operation } from '../../operations'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const user = await getUser()
  if (!user) return Response.json({ error: 'Войдите в аккаунт' }, { status: 401 })
  const now = Date.now()
  runRecurring(now)
  return Response.json(snapshot(user, now), { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: Request) {
  if (!request.headers.get('origin') || request.headers.get('origin') !== new URL(request.url).origin && request.headers.get('origin') !== process.env.APP_ORIGIN) return Response.json({ error: 'Недопустимый источник запроса' }, { status: 403 })
  const user = await getUser()
  if (!user) return Response.json({ error: 'Войдите в аккаунт' }, { status: 401 })
  if (Number(request.headers.get('content-length')) > 8 * 1024 * 1024) return Response.json({ error: 'Слишком большой запрос' }, { status: 413 })
  let context: Record<string, unknown> = { userId: user.id }
  try {
    const raw = await request.text()
    if (raw.length > 8 * 1024 * 1024) throw new WorkError('Слишком большой запрос', 413)
    const input = JSON.parse(raw) as Operation
    if (!input || typeof input !== 'object') throw new WorkError('Некорректный запрос')
    if (Number(input.userId) !== user.id) throw new WorkError('Очередь принадлежит другому аккаунту', 403)
    const taskId = Number(input.task) || undefined
    context = {
      userId: user.id, operationId: String(input.id).slice(0, 80), action: String(input.kind).slice(0, 50), task: taskId,
      creationId: typeof input.taskOperation === 'string' ? input.taskOperation.slice(0, 80) : undefined,
      title: typeof input.title === 'string' ? input.title.slice(0, 200) : undefined,
    }
    if (input.kind === 'subscribe') {
      const subscription = input.subscription as { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
      const endpoint = new URL(subscription?.endpoint || '')
      if (endpoint.protocol !== 'https:' || !/^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/.test(endpoint.hostname) || !subscription.keys?.p256dh || !subscription.keys.auth) throw new WorkError('Недопустимая подписка')
      db.prepare('INSERT INTO subscriptions VALUES (?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, subscription = excluded.subscription').run(endpoint.href, user.id, JSON.stringify(subscription))
    } else {
      if (input.media !== undefined && !mediaKinds.includes(input.kind)) throw new WorkError('Нельзя прикрепить файлы к этому действию')
      const media = await parseMedia(input.media).catch(error => { throw new WorkError(error.message) })
      applyOperation(user, input, media)
    }
    runRecurring()
    return Response.json({ ok: true })
  } catch (error) {
    if (!context.title && typeof context.task === 'number' && context.task > 0) context.title = (db.prepare('SELECT title FROM tasks WHERE id = ?').get(context.task) as { title: string } | undefined)?.title
    if (error instanceof WorkError) {
      console.warn('Операция отклонена', { ...context, status: error.status, reason: error.message })
      return Response.json({ error: error.message }, { status: error.status })
    }
    if (error instanceof SyntaxError || error instanceof TypeError) return Response.json({ error: 'Некорректный запрос' }, { status: 400 })
    console.error('Ошибка обработки операции', context, error)
    return Response.json({ error: 'Не удалось сохранить действие' }, { status: 500 })
  }
}
