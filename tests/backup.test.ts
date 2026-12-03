import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BackupService } from '../src/main/services/backup-service'
import { createEngine } from './fixtures'
import { openDatabase } from '../src/main/db/connection'

describe('backups', () => {
  it('creates a consistent copy of a live database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'worklog-backup-'))
    const dbPath = join(dir, 'worklog.db')
    const env = createEngine(undefined, dbPath)
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })

    const service = new BackupService(env.conn, dbPath, join(dir, 'backups'))
    const target = join(dir, 'manual-backup.db')
    const file = await service.create(target)

    expect(existsSync(target)).toBe(true)
    expect(file.sizeBytes).toBeGreaterThan(0)

    const validation = service.validate(target)
    expect(validation.ok).toBe(true)
    expect(validation.sessions).toBe(1)
    expect(validation.schemaVersion).toBeGreaterThanOrEqual(1)

    const copy = openDatabase({ file: target })
    const sessions = copy.sqlite.prepare('SELECT COUNT(*) AS count FROM work_sessions').get() as { count: number }
    expect(sessions.count).toBe(1)
    copy.sqlite.close()
    env.conn.sqlite.close()
  })

  it('rejects files that are not WorkLog databases', () => {
    const dir = mkdtempSync(join(tmpdir(), 'worklog-backup-'))
    const dbPath = join(dir, 'worklog.db')
    const env = createEngine(undefined, dbPath)
    const service = new BackupService(env.conn, dbPath, join(dir, 'backups'))

    const bogus = join(dir, 'bogus.db')
    writeFileSync(bogus, 'this is not a sqlite database', 'utf8')
    const validation = service.validate(bogus)
    expect(validation.ok).toBe(false)
    expect(validation.error).toBeTruthy()
    env.conn.sqlite.close()
  })

  it('lists backups newest first', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'worklog-backup-'))
    const dbPath = join(dir, 'worklog.db')
    const env = createEngine(undefined, dbPath)
    const backupDir = join(dir, 'backups')
    const service = new BackupService(env.conn, dbPath, backupDir)

    await service.create(join(backupDir, 'one.db'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    await service.create(join(backupDir, 'two.db'))

    const files = service.list()
    expect(files.length).toBe(2)
    expect(files[0].name).toBe('two.db')
    env.conn.sqlite.close()
  })
})
