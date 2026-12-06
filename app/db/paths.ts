import { join } from 'node:path'

export const dataDirectory = process.env.DATA_DIR || join(process.cwd(), 'data')
export const backupDirectory = process.env.BACKUP_DIR || join(dataDirectory, 'backups')
