import { getUser } from '../../../auth/actions'
import db from '../../../db'
import { canSeeTask, type Task } from '../../../operations'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUser()
  if (!user) return new Response(null, { status: 401 })
  const { id } = await params
  const task = db.prepare('SELECT t.* FROM tasks t JOIN task_media m ON m.task_id = t.id WHERE m.id = ? AND t.deleted = 0').get(Number(id)) as Task | undefined
  if (!task || !canSeeTask(user, task) && !db.prepare('SELECT id FROM handovers WHERE task_id = ? AND to_id = ? AND accepted_at IS NULL').get(task.id, user.id)) return new Response(null, { status: 404 })
  const file = db.prepare('SELECT mime, bytes FROM task_media WHERE id = ?').get(Number(id)) as { mime: string; bytes: Buffer }
  return new Response(new Uint8Array(file.bytes), { headers: { 'Content-Type': file.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } })
}
