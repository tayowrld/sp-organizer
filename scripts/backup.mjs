import Database from 'better-sqlite3'
import { renameSync } from 'node:fs'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export async function backup() {
  const data = process.env.DATA_DIR || resolve('data')
  const destination = process.env.BACKUP_DIR || join(data, 'backups')
  await mkdir(destination, { recursive: true, mode: 0o700 })
  const db = new Database(join(data, 'app.sqlite'), { fileMustExist: true })
  const name = `sp-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`
  const path = join(destination, name)
  try {
    const deletions = db.prepare('SELECT COUNT(*) AS count FROM tasks WHERE deleted = 1')
    let published = false
    while (!published) {
      const before = deletions.get().count
      await db.backup(`${path}.tmp`)
      const copy = new Database(`${path}.tmp`, { readonly: true })
      try {
        if (copy.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('Резервная копия не прошла проверку целостности')
      } finally { copy.close() }
      published = db.transaction(() => {
        if (before !== deletions.get().count) return false
        renameSync(`${path}.tmp`, path)
        return true
      }).immediate()
      if (!published) await rm(`${path}.tmp`, { force: true })
    }
    const files = (await readdir(destination)).filter(file => /^sp-.*\.sqlite$/.test(file)).sort().reverse()
    for (const file of files.slice(30)) await rm(join(destination, file))
    console.log(`Резервная копия сохранена: ${path}`)
  } finally { db.close(); await rm(`${path}.tmp`, { force: true }) }
}
if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) await backup()
