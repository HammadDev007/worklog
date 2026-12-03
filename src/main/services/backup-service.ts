import Database from 'better-sqlite3'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { BackupFile } from '../../shared/types'
import { LATEST_VERSION } from '../db/migrations'
import type { Db } from '../db/connection'

export interface ValidationResult {
  ok: boolean
  error?: string
  schemaVersion?: number
  sessions?: number
  activities?: number
}

const REQUIRED_TABLES = ['work_sessions', 'activity_logs', 'break_records', 'reminder_records', 'settings']

export class BackupService {
  constructor(
    private readonly conn: Db,
    private readonly dbPath: string,
    private readonly backupDir: string
  ) {
    if (!existsSync(backupDir)) mkdirSync(backupDir, { recursive: true })
  }

  defaultPath(): string {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
    return join(this.backupDir, `worklog-backup-${stamp}.db`)
  }

  async create(dest: string): Promise<BackupFile> {
    const target = dest.endsWith('.db') ? dest : `${dest}.db`
    await this.conn.sqlite.backup(target)
    const stat = statSync(target)
    return {
      path: target,
      name: basename(target),
      sizeBytes: stat.size,
      modifiedAt: stat.mtimeMs
    }
  }

  validate(path: string): ValidationResult {
    if (!existsSync(path)) return { ok: false, error: 'File does not exist.' }
    let db: Database.Database | null = null
    try {
      db = new Database(path, { readonly: true, fileMustExist: true })
      const integrityRows = db.pragma('integrity_check') as Array<{ integrity_check: string }>
      const integrity = integrityRows.map((row) => row.integrity_check).join('; ')
      if (integrity.toLowerCase() !== 'ok') {
        return { ok: false, error: `Integrity check failed: ${integrity}` }
      }
      const tables = new Set(
        (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
          (row) => row.name
        )
      )
      const missing = REQUIRED_TABLES.filter((table) => !tables.has(table))
      if (missing.length) return { ok: false, error: `Not a WorkLog database (missing ${missing.join(', ')}).` }
      const version = (db.pragma('user_version', { simple: true }) as number) ?? 0
      if (version > LATEST_VERSION) {
        return { ok: false, error: `Database schema v${version} is newer than this app supports (v${LATEST_VERSION}).` }
      }
      const sessions = (db.prepare('SELECT COUNT(*) AS count FROM work_sessions').get() as { count: number }).count
      const activities = (db.prepare('SELECT COUNT(*) AS count FROM activity_logs').get() as { count: number }).count
      return { ok: true, schemaVersion: version, sessions, activities }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Unreadable database file.' }
    } finally {
      db?.close()
    }
  }

  /** Copies the live DB aside, then replaces it with the validated backup. */
  prepareRestore(backupPath: string): { safetyCopy: string } {
    const validation = this.validate(backupPath)
    if (!validation.ok) throw new Error(validation.error ?? 'Invalid backup file.')
    if (backupPath === this.dbPath) throw new Error('The selected file is the live database.')

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
    const safetyCopy = join(this.backupDir, `pre-restore-${stamp}.db`)
    if (existsSync(this.dbPath)) copyFileSync(this.dbPath, safetyCopy)
    this.conn.sqlite.close()
    copyFileSync(backupPath, this.dbPath)
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${this.dbPath}${suffix}`
      if (existsSync(sidecar)) {
        try {
          copyFileSync(sidecar, `${sidecar}.pre-restore`)
        } catch {
          /* sidecars are best-effort */
        }
      }
    }
    return { safetyCopy }
  }

  list(): BackupFile[] {
    if (!existsSync(this.backupDir)) return []
    return readdirSync(this.backupDir)
      .filter((name) => name.endsWith('.db'))
      .map((name) => {
        const path = join(this.backupDir, name)
        const stat = statSync(path)
        return { path, name, sizeBytes: stat.size, modifiedAt: stat.mtimeMs }
      })
      .sort((a, b) => b.modifiedAt - a.modifiedAt)
  }
}
