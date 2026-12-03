import type Database from 'better-sqlite3'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface Migration {
  version: number
  name: string
  sql: string
}

const INIT_SQL = `
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  default_working_duration_minutes INTEGER NOT NULL DEFAULT 300
    CHECK (default_working_duration_minutes BETWEEN 1 AND 1440),
  default_reminder_interval_minutes INTEGER NOT NULL DEFAULT 30
    CHECK (default_reminder_interval_minutes BETWEEN 1 AND 720),
  last_custom_working_duration_minutes INTEGER
    CHECK (last_custom_working_duration_minutes IS NULL OR last_custom_working_duration_minutes BETWEEN 1 AND 1440),
  last_custom_reminder_interval_minutes INTEGER
    CHECK (last_custom_reminder_interval_minutes IS NULL OR last_custom_reminder_interval_minutes BETWEEN 1 AND 720),
  alarm_sound TEXT NOT NULL DEFAULT 'chime',
  alarm_volume INTEGER NOT NULL DEFAULT 70 CHECK (alarm_volume BETWEEN 0 AND 100),
  alarm_max_ring_minutes INTEGER NOT NULL DEFAULT 5 CHECK (alarm_max_ring_minutes BETWEEN 0 AND 60),
  theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('light','dark','system')),
  time_format TEXT NOT NULL DEFAULT '12h' CHECK (time_format IN ('12h','24h')),
  week_starts_on INTEGER NOT NULL DEFAULT 1 CHECK (week_starts_on IN (0,1)),
  launch_at_startup INTEGER NOT NULL DEFAULT 0 CHECK (launch_at_startup IN (0,1)),
  start_minimized INTEGER NOT NULL DEFAULT 1 CHECK (start_minimized IN (0,1)),
  close_to_tray INTEGER NOT NULL DEFAULT 1 CHECK (close_to_tray IN (0,1)),
  stale_after_timeouts INTEGER NOT NULL DEFAULT 3 CHECK (stale_after_timeouts BETWEEN 1 AND 10),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS work_sessions (
  id INTEGER PRIMARY KEY,
  session_date TEXT NOT NULL,
  check_in_at INTEGER NOT NULL,
  check_out_at INTEGER,
  expected_duration_minutes INTEGER NOT NULL CHECK (expected_duration_minutes BETWEEN 1 AND 1440),
  reminder_interval_minutes INTEGER NOT NULL CHECK (reminder_interval_minutes BETWEEN 1 AND 720),
  actual_session_duration_minutes INTEGER,
  total_break_duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK (total_break_duration_minutes >= 0),
  unavailable_duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK (unavailable_duration_minutes >= 0),
  net_working_duration_minutes INTEGER,
  status TEXT NOT NULL CHECK (status IN ('active','completed')),
  pause_reason TEXT CHECK (pause_reason IN ('break','stale','reconciling')),
  schedule_anchor_at INTEGER NOT NULL,
  next_reminder_at INTEGER,
  target_reached_at INTEGER,
  target_notified_at INTEGER,
  consecutive_timeouts INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_timeouts >= 0),
  last_heartbeat_at INTEGER,
  check_in_utc_offset_minutes INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (check_out_at IS NULL OR check_out_at >= check_in_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_sessions_single_open ON work_sessions(status) WHERE status <> 'completed';
CREATE INDEX IF NOT EXISTS ix_sessions_date ON work_sessions(session_date DESC);
CREATE INDEX IF NOT EXISTS ix_sessions_open ON work_sessions(check_out_at) WHERE check_out_at IS NULL;

CREATE TABLE IF NOT EXISTS break_records (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES work_sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'break' CHECK (kind IN ('break','system_gap')),
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  duration_minutes INTEGER,
  description TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_break_one_open ON break_records(session_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_breaks_session ON break_records(session_id, started_at);

CREATE TABLE IF NOT EXISTS reminder_records (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES work_sessions(id) ON DELETE CASCADE,
  scheduled_at INTEGER NOT NULL,
  triggered_at INTEGER,
  acknowledged_at INTEGER,
  status TEXT NOT NULL CHECK (status IN
    ('scheduled','firing','acknowledged','completed','missed','expired','suppressed','cancelled')),
  interval_minutes INTEGER NOT NULL CHECK (interval_minutes BETWEEN 1 AND 720),
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_reminder_one_pending ON reminder_records(session_id) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS ix_reminder_due ON reminder_records(status, scheduled_at);
CREATE INDEX IF NOT EXISTS ix_reminder_session ON reminder_records(session_id, scheduled_at);

CREATE TABLE IF NOT EXISTS activity_logs (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES work_sessions(id) ON DELETE CASCADE,
  reminder_id INTEGER REFERENCES reminder_records(id) ON DELETE SET NULL,
  description TEXT NOT NULL DEFAULT '',
  period_start_at INTEGER NOT NULL,
  period_end_at INTEGER NOT NULL,
  reminder_at INTEGER,
  entry_deadline_at INTEGER,
  entry_completed_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending','saved','auto_timeout','missed','unaccounted','voided')),
  is_auto_generated INTEGER NOT NULL DEFAULT 0 CHECK (is_auto_generated IN (0,1)),
  is_edited INTEGER NOT NULL DEFAULT 0 CHECK (is_edited IN (0,1)),
  source TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual','auto_timeout','recovery','break_boundary','checkout')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (period_end_at > period_start_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_activity_reminder ON activity_logs(reminder_id) WHERE reminder_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_activity_session_period ON activity_logs(session_id, period_start_at);
CREATE INDEX IF NOT EXISTS ix_activity_pending ON activity_logs(status) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS ix_activity_status ON activity_logs(status, period_start_at);

CREATE TABLE IF NOT EXISTS app_events (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  type TEXT NOT NULL,
  session_id INTEGER REFERENCES work_sessions(id) ON DELETE SET NULL,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS ix_app_events_at ON app_events(at);
CREATE INDEX IF NOT EXISTS ix_app_events_session ON app_events(session_id, at);

CREATE TABLE IF NOT EXISTS runtime_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  app_version TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  last_started_at INTEGER,
  last_heartbeat_at INTEGER,
  last_shutdown_at INTEGER,
  last_tick_at INTEGER
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS activity_fts USING fts5(
  description, content='activity_logs', content_rowid='id', tokenize='unicode61'
);

CREATE TRIGGER IF NOT EXISTS activity_fts_ai AFTER INSERT ON activity_logs BEGIN
  INSERT INTO activity_fts(rowid, description) VALUES (new.id, new.description);
END;
CREATE TRIGGER IF NOT EXISTS activity_fts_ad AFTER DELETE ON activity_logs BEGIN
  INSERT INTO activity_fts(activity_fts, rowid, description) VALUES ('delete', old.id, old.description);
END;
CREATE TRIGGER IF NOT EXISTS activity_fts_au AFTER UPDATE OF description ON activity_logs BEGIN
  INSERT INTO activity_fts(activity_fts, rowid, description) VALUES ('delete', old.id, old.description);
  INSERT INTO activity_fts(rowid, description) VALUES (new.id, new.description);
END;

CREATE VIEW IF NOT EXISTS v_break_totals AS
SELECT session_id,
       SUM(CASE WHEN kind = 'break' THEN COALESCE(duration_minutes,0) ELSE 0 END) AS break_minutes,
       SUM(CASE WHEN kind = 'system_gap' THEN COALESCE(duration_minutes,0) ELSE 0 END) AS gap_minutes
FROM break_records GROUP BY session_id;

INSERT OR IGNORE INTO settings (id, created_at, updated_at) VALUES (1, unixepoch()*1000, unixepoch()*1000);
INSERT OR IGNORE INTO runtime_state (id, app_version, schema_version) VALUES (1, '0.0.0', 1);
`

export const MIGRATIONS: Migration[] = [{ version: 1, name: 'init', sql: INIT_SQL }]

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0

export function currentVersion(sqlite: Database.Database): number {
  const value = sqlite.pragma('user_version', { simple: true })
  return typeof value === 'number' ? value : 0
}

export interface MigrateOptions {
  dbPath: string
  backupDir?: string
  now?: () => number
  /** Skip the backup (used for brand-new or in-memory databases). */
  skipBackup?: boolean
}

export interface MigrateResult {
  from: number
  to: number
  backupPath: string | null
}

/**
 * Applies migrations in a transaction. An existing database is backed up with
 * VACUUM INTO before any upgrade, so a failed migration can never destroy data.
 */
export function migrate(sqlite: Database.Database, options: MigrateOptions): MigrateResult {
  const from = currentVersion(sqlite)
  const target = LATEST_VERSION
  if (from >= target) return { from, to: from, backupPath: null }

  let backupPath: string | null = null
  const hasData = from > 0 && options.dbPath !== ':memory:'
  if (hasData && !options.skipBackup) {
    const dir = options.backupDir ?? join(dirname(options.dbPath), 'backups')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const stamp = new Date(options.now?.() ?? Date.now()).toISOString().replace(/[:.]/g, '-')
    backupPath = join(dir, `pre-migration-v${from}-${stamp}.db`)
    sqlite.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`)
  }

  for (const migration of MIGRATIONS) {
    if (migration.version <= from) continue
    const apply = sqlite.transaction(() => {
      sqlite.exec(migration.sql)
      sqlite
        .prepare('INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(migration.version, migration.name, options.now?.() ?? Date.now())
      sqlite.pragma(`user_version = ${migration.version}`)
    })
    apply()
  }

  const to = currentVersion(sqlite)
  return { from, to, backupPath }
}

export function checkIntegrity(sqlite: Database.Database): string {
  const rows = sqlite.pragma('integrity_check') as Array<{ integrity_check: string }>
  return rows.map((row) => row.integrity_check).join('; ')
}
