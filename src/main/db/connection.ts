import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { schema } from './schema'
import { checkIntegrity, migrate, type MigrateResult } from './migrations'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { mkdirSync } from 'node:fs'

export interface Db {
  sqlite: Database.Database
  db: BetterSQLite3Database<typeof schema>
  path: string
  migration: MigrateResult
}

export interface OpenOptions {
  file: string
  backupDir?: string
  skipBackup?: boolean
  now?: () => number
}

export function openDatabase(options: OpenOptions): Db {
  if (options.file !== ':memory:') {
    const dir = dirname(options.file)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  }

  const sqlite = new Database(options.file)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('synchronous = NORMAL')
  sqlite.pragma('busy_timeout = 5000')

  const migration = migrate(sqlite, {
    dbPath: options.file,
    backupDir: options.backupDir,
    skipBackup: options.skipBackup,
    now: options.now
  })

  const db = drizzle(sqlite, { schema })
  return { sqlite, db, path: options.file, migration }
}

export function healthOf(conn: Db): { ok: boolean; sqliteVersion: string; integrity: string; schemaVersion: number } {
  const versionRow = conn.sqlite.prepare('SELECT sqlite_version() AS version').get() as { version: string }
  const integrity = checkIntegrity(conn.sqlite)
  const schemaVersion = conn.sqlite.pragma('user_version', { simple: true }) as number
  return {
    ok: integrity.toLowerCase() === 'ok',
    sqliteVersion: versionRow.version,
    integrity,
    schemaVersion
  }
}
