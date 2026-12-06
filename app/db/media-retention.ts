import { backupDirectory } from './paths'
import Database from 'better-sqlite3'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

type Identity = { id: number; client_id: string | null; created_at: string; created_by: number }

function erase(db: Database.Database, id: number) {
  db.prepare('UPDATE task_events SET photo = NULL, mime = NULL WHERE task_id = ? AND photo IS NOT NULL').run(id)
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'task_media'").get()) db.prepare('DELETE FROM task_media WHERE task_id = ?').run(id)
}

export function eraseTaskMedia(db: Database.Database, id: number) {
  const hasMedia = db.prepare('SELECT 1 FROM task_media WHERE task_id = ? UNION ALL SELECT 1 FROM task_events WHERE task_id = ? AND photo IS NOT NULL LIMIT 1').get(id, id)
  if (!hasMedia) return
  const task = db.prepare('SELECT id, client_id, created_at, created_by FROM tasks WHERE id = ?').get(id) as Identity
  erase(db, id)
  if (!existsSync(backupDirectory)) return
  for (const name of readdirSync(backupDirectory).filter(name => /^sp-.*\.sqlite$/.test(name))) {
    const copy = new Database(join(backupDirectory, name), { fileMustExist: true })
    try {
      if (!copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'task_events'").get()) continue
      const saved = copy.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Identity | undefined
      if (!saved || saved.created_at !== task.created_at || saved.created_by !== task.created_by || (saved.client_id ?? null) !== task.client_id) continue
      copy.pragma('secure_delete = ON')
      copy.transaction(() => erase(copy, id)).immediate()
    } finally { copy.close() }
  }
}
