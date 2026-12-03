import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AUTO_SAVE_GRACE_MS, AUTO_SAVE_TEXT, MINUTE } from '../src/shared/constants'
import { openDatabase } from '../src/main/db/connection'
import { Engine, EngineError } from '../src/main/services/engine'
import { createEngine, lastFired } from './fixtures'

function fireAndAck(env: ReturnType<typeof createEngine>): number {
  const fired = lastFired(env.events)
  env.engine.acknowledge(fired.payload.reminderId)
  return fired.payload.activityId
}

describe('sessions', () => {
  it('creates one active session and schedules the first reminder', () => {
    const env = createEngine()
    const session = env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    const snapshot = env.engine.snapshot()

    expect(session.status).toBe('active')
    expect(snapshot.session?.id).toBe(session.id)
    expect(snapshot.session?.nextReminderAt).toBe(env.start + 30 * MINUTE)
    expect(snapshot.activities).toHaveLength(0)
  })

  it('refuses a second simultaneous check-in', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    try {
      env.engine.checkIn({ expectedMinutes: 240, intervalMinutes: 15 })
      throw new Error('expected failure')
    } catch (error) {
      expect(error).toBeInstanceOf(EngineError)
      expect((error as EngineError).code).toBe('SESSION_ACTIVE')
    }
  })

  it('enforces one open session at the database level', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    expect(() =>
      env.engine.repo.insertSession({
        sessionDate: '2026-01-05',
        checkInAt: env.start + 1000,
        expectedDurationMinutes: 60,
        reminderIntervalMinutes: 15,
        scheduleAnchorAt: env.start + 1000,
        nextReminderAt: null,
        checkInUtcOffsetMinutes: 0,
        lastHeartbeatAt: env.start,
        now: env.start
      })
    ).toThrow()
  })

  it('restores an active session and its schedule after a restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'worklog-restore-'))
    const file = join(dir, 'test.db')
    const first = createEngine(undefined, file)
    const session = first.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    first.conn.sqlite.close()

    const clock = first.clock
    clock.advance(5 * MINUTE)
    const conn = openDatabase({ file })
    const engine = new Engine(conn, clock, 'test')
    engine.init()
    const snapshot = engine.snapshot()

    expect(snapshot.session?.id).toBe(session.id)
    expect(snapshot.session?.status).toBe('active')
    expect(snapshot.session?.nextReminderAt).toBe(first.start + 30 * MINUTE)
    conn.sqlite.close()
  })

  it('calculates checkout totals excluding breaks', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(30 * MINUTE)
    env.engine.startBreak()
    env.clock.advance(15 * MINUTE)
    env.engine.resume()
    env.clock.advance(15 * MINUTE)
    env.engine.checkOut()

    const snapshot = env.engine.snapshot()
    expect(snapshot.session?.status).toBe('completed')
    expect(snapshot.session?.elapsedMs).toBe(60 * MINUTE)
    expect(snapshot.session?.breakMs).toBe(15 * MINUTE)
    expect(snapshot.session?.netMs).toBe(45 * MINUTE)
  })
})

describe('reminders', () => {
  it('fires at the exact planned slot with the planned period', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(30 * MINUTE)
    env.engine.tick()

    const snapshot = env.engine.snapshot()
    expect(env.events.filter((event) => event.type === 'fired')).toHaveLength(1)
    expect(snapshot.ringing?.scheduledAt).toBe(env.start + 30 * MINUTE)
    expect(snapshot.activities).toHaveLength(1)
    expect(snapshot.activities[0].periodStartAt).toBe(env.start)
    expect(snapshot.activities[0].periodEndAt).toBe(env.start + 30 * MINUTE)
    expect(snapshot.activities[0].status).toBe('pending')
  })

  it('never double-fires for the same reminder', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(30 * MINUTE)
    env.engine.tick()
    env.engine.tick()
    env.engine.tick()

    expect(env.events.filter((event) => event.type === 'fired')).toHaveLength(1)
    expect(env.engine.snapshot().activities).toHaveLength(1)
  })

  it('preserves the original period when the entry is saved late', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(30 * MINUTE)
    env.engine.tick()
    const activityId = fireAndAck(env)
    const slot = env.start + 30 * MINUTE
    env.clock.advance(7 * MINUTE)
    env.engine.saveActivity(activityId, 'Emails and planning')

    const activity = env.engine.snapshot().activities[0]
    expect(activity.periodStartAt).toBe(env.start)
    expect(activity.periodEndAt).toBe(slot)
    expect(activity.entryCompletedAt).toBe(slot + 7 * MINUTE)
    expect(activity.status).toBe('saved')
  })

  it('auto-saves exactly at the ten-minute deadline', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(30 * MINUTE)
    env.engine.tick()
    fireAndAck(env)
    const pending = env.engine.snapshot().pending[0]
    expect(pending.deadlineAt).toBe(env.start + 40 * MINUTE)

    env.clock.advance(AUTO_SAVE_GRACE_MS)
    env.engine.tick()

    const activity = env.engine.snapshot().activities[0]
    expect(activity.status).toBe('auto_timeout')
    expect(activity.description).toBe(AUTO_SAVE_TEXT)
    expect(activity.isAutoGenerated).toBe(true)
    expect(activity.entryCompletedAt).toBe(env.start + 40 * MINUTE)
    expect(activity.periodEndAt).toBe(env.start + 30 * MINUTE)
  })

  it('freezes the schedule after three consecutive unanswered reminders', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })

    for (let index = 0; index < 3; index += 1) {
      // First cycle: 30 min to the first slot. Later cycles: 20 min because the
      // ten-minute grace window already elapsed after the previous auto-save.
      env.clock.advance(index === 0 ? 30 * MINUTE : 20 * MINUTE)
      env.engine.tick()
      fireAndAck(env)
      env.clock.advance(AUTO_SAVE_GRACE_MS)
      env.engine.tick()
    }

    const snapshot = env.engine.snapshot()
    expect(snapshot.session?.pauseReason).toBe('stale')
    expect(snapshot.review?.reason).toBe('stale')
    expect(snapshot.session?.nextReminderAt).toBeNull()
    expect(snapshot.activities.filter((activity) => activity.status === 'auto_timeout')).toHaveLength(3)
    expect(env.events.filter((event) => event.type === 'frozen')).toHaveLength(1)
  })

  it('re-anchors the reminder clock after a break', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(20 * MINUTE)
    env.engine.startBreak()

    let snapshot = env.engine.snapshot()
    expect(snapshot.session?.onBreak).toBe(true)
    expect(snapshot.session?.nextReminderAt).toBeNull()

    env.clock.advance(15 * MINUTE)
    env.engine.tick()
    expect(env.events.filter((event) => event.type === 'fired')).toHaveLength(0)

    env.engine.resume()
    snapshot = env.engine.snapshot()
    const resumeAt = env.start + 35 * MINUTE
    expect(snapshot.session?.nextReminderAt).toBe(resumeAt + 30 * MINUTE)
    expect(snapshot.breaks[0].durationMs).toBe(15 * MINUTE)
  })

  it('applies an interval change to the pending reminder without duplicates', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(5 * MINUTE)
    env.engine.updateInterval(15)

    const reminders = env.engine.repo.listReminders(env.engine.snapshot().session!.id)
    expect(reminders).toHaveLength(1)
    expect(reminders[0].status).toBe('scheduled')
    expect(reminders[0].intervalMinutes).toBe(15)
    expect(env.engine.snapshot().session?.nextReminderAt).toBe(env.start + 15 * MINUTE)
  })
})

describe('recovery', () => {
  it('marks every missed interval without pretending an alarm fired', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(180 * MINUTE)
    env.engine.tick()

    const snapshot = env.engine.snapshot()
    expect(env.events.filter((event) => event.type === 'fired')).toHaveLength(0)
    expect(snapshot.session?.pauseReason).toBe('reconciling')
    expect(snapshot.review?.reason).toBe('reconciling')
    expect(snapshot.review?.count).toBe(6)
    expect(snapshot.review?.from).toBe(env.start)
    expect(snapshot.review?.to).toBe(env.start + 180 * MINUTE)
    expect(snapshot.activities.every((activity) => activity.status === 'missed')).toBe(true)
  })

  it('reconciles a missed block as unavailable time and resumes', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(180 * MINUTE)
    env.engine.tick()
    env.engine.reconcile({ mode: 'away' })

    const snapshot = env.engine.snapshot()
    expect(snapshot.review).toBeNull()
    expect(snapshot.session?.pauseReason).toBeNull()
    expect(snapshot.session?.unavailableMs).toBe(180 * MINUTE)
    expect(snapshot.session?.netMs).toBe(0)
    expect(snapshot.session?.nextReminderAt).toBe(env.start + 210 * MINUTE)
    expect(snapshot.activities.filter((activity) => activity.status === 'missed')).toHaveLength(0)
  })

  it('reconciles missed intervals into one written note', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(120 * MINUTE)
    env.engine.tick()
    env.engine.reconcile({ mode: 'describe', description: 'Offline workshop' })

    const snapshot = env.engine.snapshot()
    const saved = snapshot.activities.filter((activity) => activity.status === 'saved')
    expect(saved).toHaveLength(1)
    expect(saved[0].description).toBe('Offline workshop')
    expect(saved[0].periodStartAt).toBe(env.start)
    expect(saved[0].periodEndAt).toBe(env.start + 120 * MINUTE)
  })

  it('does not duplicate or invent alarms after a forward clock jump', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(10 * MINUTE)
    env.clock.driftWall(120 * MINUTE)
    env.engine.tick()

    const snapshot = env.engine.snapshot()
    expect(env.events.filter((event) => event.type === 'fired')).toHaveLength(0)
    expect(snapshot.session?.pauseReason).toBe('reconciling')
    expect(snapshot.review?.count).toBeGreaterThan(0)
  })

  it('keeps the next reminder in the future after a backward clock jump', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(10 * MINUTE)
    env.clock.driftWall(-60 * MINUTE)
    env.engine.tick()

    const snapshot = env.engine.snapshot()
    expect(snapshot.session?.nextReminderAt).not.toBeNull()
    expect(snapshot.session?.nextReminderAt as number).toBeGreaterThan(env.clock.now())
    expect(env.engine.repo.listReminders(snapshot.session!.id).filter((row) => row.status === 'scheduled')).toHaveLength(1)
  })

  it('continues after a stale freeze with a fresh anchor', () => {
    const env = createEngine()
    env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })
    env.clock.advance(30 * MINUTE)
    env.engine.tick()
    fireAndAck(env)
    env.clock.advance(AUTO_SAVE_GRACE_MS)
    env.engine.tick()
    env.engine.repo.updateSession(env.engine.snapshot().session!.id, {
      pauseReason: 'stale',
      nextReminderAt: null,
      consecutiveTimeouts: 3
    })

    env.engine.continueAfterReview()
    const snapshot = env.engine.snapshot()
    expect(snapshot.session?.pauseReason).toBeNull()
    expect(snapshot.session?.nextReminderAt).toBe(env.clock.now() + 30 * MINUTE)
    expect(snapshot.session?.consecutiveTimeouts).toBe(0)
  })
})
