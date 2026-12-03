import { DateTime } from 'luxon'
import {
  AUTO_SAVE_GRACE_MS,
  AUTO_SAVE_TEXT,
  CLOCK_DRIFT_MS,
  FIRE_GRACE_MS,
  HEARTBEAT_INTERVAL_MS,
  MINUTE,
  RECONCILE_MAX_SLOTS,
  WAKE_GAP_MS
} from '../../shared/constants'
import {
  breakDuration,
  netMs,
  nextSlot,
  projectedTargetAt,
  slotsBetween,
  sumBreaks
} from '../../shared/domain/schedule'
import { localDate } from '../../shared/domain/time'
import type {
  ActivityDTO,
  AlarmPayload,
  EngineEvent,
  PendingEntry,
  ReviewState,
  RingingState,
  SettingsDTO,
  SessionRow,
  SessionSummary,
  Snapshot
} from '../../shared/types'
import type { Db } from '../db/connection'
import { Repo, toActivityDTO, toBreakDTO } from '../db/repositories'
import type { SessionDbRow } from '../db/schema'

export interface Clock {
  now(): number
  monotonic(): number
}

export const systemClock: Clock = {
  now: () => Date.now(),
  monotonic: () => Number(process.hrtime.bigint() / 1_000_000n)
}

export class EngineError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'EngineError'
  }
}

export interface CheckInPayload {
  expectedMinutes: number
  intervalMinutes: number
}

export interface ReconcilePayload {
  mode: 'describe' | 'away' | 'perSlot'
  description?: string
  entries?: { activityId: number; description: string }[]
}

export class Engine {
  readonly repo: Repo
  private listeners = new Set<(event: EngineEvent) => void>()
  private ringing: RingingState | null = null
  private lastWall = 0
  private lastMono = 0
  private lastHeartbeat = 0

  constructor(
    readonly conn: Db,
    private readonly clock: Clock = systemClock,
    readonly version = '0.1.0'
  ) {
    this.repo = new Repo(conn)
  }

  onEvent(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(event: EngineEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  settings(): SettingsDTO {
    return this.repo.getSettings()
  }

  /** Startup: restore the session, repair orphaned reminders, detect downtime. */
  init(): void {
    const now = this.clock.now()
    const runtime = this.repo.getRuntime()
    this.lastWall = now
    this.lastMono = this.clock.monotonic()
    this.lastHeartbeat = now
    this.repo.markStarted(now, this.version)
    this.repo.updateRuntimeSchema(
      (this.conn.sqlite.pragma('user_version', { simple: true }) as number) ?? 1
    )

    const open = this.repo.getOpenSession()
    if (!open) {
      this.emit({ type: 'state_changed' })
      return
    }

    // A reminder that was ringing when the app died becomes an entry task, not a
    // phantom alarm. The record survives; only the sound is not replayed.
    for (const reminder of this.repo.listRemindersWithStatus(open.id, ['firing'])) {
      this.repo.updateReminder(reminder.id, { status: 'acknowledged', acknowledgedAt: now, updatedAt: now })
      const activity = this.repo.getActivityByReminder(reminder.id)
      if (activity && activity.status === 'pending' && activity.entryDeadlineAt === null) {
        this.repo.updateActivity(activity.id, { entryDeadlineAt: now + AUTO_SAVE_GRACE_MS, updatedAt: now })
      }
      this.repo.logEvent('ringing_restored', now, open.id, `reminder ${reminder.id}`)
    }

    this.autoSaveOverdue(now)

    const fresh = this.repo.getOpenSession()
    if (!fresh) {
      this.emit({ type: 'state_changed' })
      return
    }

    const away = runtime.lastHeartbeatAt ? now - runtime.lastHeartbeatAt : 0
    if (away > WAKE_GAP_MS) {
      this.repo.logEvent('startup_gap', now, fresh.id, `${Math.round(away / MINUTE)} min`)
      this.catchUp(now)
    } else {
      this.ensureSchedule(fresh, now)
    }

    this.repo.heartbeat(now, fresh.id)
    this.emit({ type: 'state_changed' })
  }

  shutdown(): void {
    const now = this.clock.now()
    this.repo.heartbeat(now, this.repo.getOpenSession()?.id)
    this.repo.markShutdown(now)
  }

  // ---------------------------------------------------------------- sessions

  checkIn(input: CheckInPayload): SessionRow {
    const now = this.clock.now()
    const existing = this.repo.getOpenSession()
    if (existing) throw new EngineError('SESSION_ACTIVE', 'A work session is already active.')

    const settings = this.settings()
    const sessionDate = localDate(now)
    const offset = DateTime.fromMillis(now).offset
    const nextAt = now + input.intervalMinutes * MINUTE

    const run = this.conn.sqlite.transaction(() => {
      const session = this.repo.insertSession({
        sessionDate,
        checkInAt: now,
        expectedDurationMinutes: input.expectedMinutes,
        reminderIntervalMinutes: input.intervalMinutes,
        scheduleAnchorAt: now,
        nextReminderAt: nextAt,
        checkInUtcOffsetMinutes: offset,
        lastHeartbeatAt: now,
        now
      })
      this.repo.insertReminder({
        sessionId: session.id,
        scheduledAt: nextAt,
        status: 'scheduled',
        intervalMinutes: input.intervalMinutes,
        now
      })
      this.repo.updateSettings({
        lastCustomWorkingDurationMinutes: (settings.defaultWorkingDurationMinutes === input.expectedMinutes
          ? settings.lastCustomWorkingDurationMinutes
          : input.expectedMinutes),
        lastCustomReminderIntervalMinutes: (settings.defaultReminderIntervalMinutes === input.intervalMinutes
          ? settings.lastCustomReminderIntervalMinutes
          : input.intervalMinutes)
      })
      this.repo.logEvent('check_in', now, session.id)
      return this.repo.getSession(session.id) as SessionDbRow
    })

    const session = run()
    this.emit({ type: 'state_changed' })
    return this.toSessionRow(session)
  }

  checkOut(now = this.clock.now()): void {
    const session = this.repo.getOpenSession()
    if (!session) throw new EngineError('NO_SESSION', 'There is no active work session.')

    const openBreak = this.repo.getOpenBreak(session.id)
    const pending = this.repo.listPendingActivities(session.id)
    const lastBoundary = this.repo.lastBoundaryAt(session.id, session.checkInAt)

    const run = this.conn.sqlite.transaction(() => {
      if (openBreak) {
        this.repo.updateBreak(openBreak.id, {
          endedAt: now,
          durationMinutes: Math.max(0, Math.round((now - openBreak.startedAt) / MINUTE)),
          updatedAt: now
        })
      }

      for (const activity of pending) {
        this.repo.updateActivity(activity.id, {
          status: 'auto_timeout',
          description: activity.description || AUTO_SAVE_TEXT,
          isAutoGenerated: true,
          entryDeadlineAt: null,
          entryCompletedAt: now,
          source: 'auto_timeout',
          updatedAt: now
        })
      }

      // Close the final partial interval so the timeline reaches checkout.
      if (now - lastBoundary >= MINUTE) {
        this.repo.insertActivity({
          sessionId: session.id,
          reminderId: null,
          description: '',
          periodStartAt: lastBoundary,
          periodEndAt: now,
          reminderAt: null,
          entryDeadlineAt: null,
          status: 'unaccounted',
          isAutoGenerated: true,
          source: 'checkout',
          now
        })
      }

      this.repo.cancelPendingReminders(session.id, 'cancelled', now)
      const breaks = this.repo.listBreaks(session.id).map((row) => toBreakDTO(row, now))
      const breakMs = sumBreaks(breaks, now, 'break')
      const unavailableMs = sumBreaks(breaks, now, 'system_gap')
      const actualMinutes = Math.max(0, Math.round((now - session.checkInAt) / MINUTE))
      const breakMinutes = Math.round(breakMs / MINUTE)
      const unavailableMinutes = Math.round(unavailableMs / MINUTE)
      const netMinutes = Math.max(0, actualMinutes - breakMinutes - unavailableMinutes)

      this.repo.updateSession(session.id, {
        checkOutAt: now,
        actualSessionDurationMinutes: actualMinutes,
        totalBreakDurationMinutes: breakMinutes,
        unavailableDurationMinutes: unavailableMinutes,
        netWorkingDurationMinutes: netMinutes,
        status: 'completed',
        pauseReason: null,
        nextReminderAt: null,
        updatedAt: now
      })
      this.repo.logEvent('check_out', now, session.id, `${netMinutes} net min`)
    })

    run()
    this.ringing = null
    this.emit({ type: 'alarm_stop' })
    this.emit({ type: 'state_changed' })
  }

  startBreak(description?: string, now = this.clock.now()): void {
    const session = this.repo.getOpenSession()
    if (!session) throw new EngineError('NO_SESSION', 'There is no active work session.')
    if (this.repo.getOpenBreak(session.id)) throw new EngineError('ON_BREAK', 'A break is already active.')
    if (session.pauseReason === 'reconciling') {
      throw new EngineError('RECONCILING', 'Resolve the unaccounted time before starting a break.')
    }

    const lastBoundary = this.repo.lastBoundaryAt(session.id, session.checkInAt)

    const run = this.conn.sqlite.transaction(() => {
      if (this.ringing) {
        const reminder = this.repo.getReminder(this.ringing.reminderId)
        if (reminder && reminder.status === 'firing') {
          this.repo.updateReminder(reminder.id, { status: 'suppressed', updatedAt: now })
        }
        const activity = this.repo.getActivityByReminder(this.ringing.reminderId)
        if (activity && activity.status === 'pending') {
          this.repo.updateActivity(activity.id, {
            entryDeadlineAt: now + AUTO_SAVE_GRACE_MS,
            updatedAt: now
          })
        }
        this.ringing = null
      }

      if (now - lastBoundary >= MINUTE) {
        this.repo.insertActivity({
          sessionId: session.id,
          reminderId: null,
          description: '',
          periodStartAt: lastBoundary,
          periodEndAt: now,
          reminderAt: null,
          entryDeadlineAt: null,
          status: 'unaccounted',
          isAutoGenerated: true,
          source: 'break_boundary',
          now
        })
      }

      this.repo.insertBreak({
        sessionId: session.id,
        kind: 'break',
        startedAt: now,
        description: description ?? null,
        now
      })
      this.repo.cancelPendingReminders(session.id, 'cancelled', now)
      this.repo.updateSession(session.id, {
        pauseReason: 'break',
        scheduleAnchorAt: now,
        nextReminderAt: null,
        updatedAt: now
      })
      this.repo.logEvent('break_start', now, session.id)
    })

    run()
    this.emit({ type: 'alarm_stop' })
    this.emit({ type: 'state_changed' })
  }

  resume(now = this.clock.now()): void {
    const session = this.repo.getOpenSession()
    if (!session) throw new EngineError('NO_SESSION', 'There is no active work session.')
    const open = this.repo.getOpenBreak(session.id)
    if (!open) throw new EngineError('NO_BREAK', 'There is no active break.')

    const run = this.conn.sqlite.transaction(() => {
      this.repo.updateBreak(open.id, {
        endedAt: now,
        durationMinutes: Math.max(0, Math.round((now - open.startedAt) / MINUTE)),
        updatedAt: now
      })
      this.repo.updateSession(session.id, {
        pauseReason: null,
        scheduleAnchorAt: now,
        nextReminderAt: now + session.reminderIntervalMinutes * MINUTE,
        updatedAt: now
      })
      this.repo.cancelPendingReminders(session.id, 'cancelled', now)
      this.repo.insertReminder({
        sessionId: session.id,
        scheduledAt: now + session.reminderIntervalMinutes * MINUTE,
        status: 'scheduled',
        intervalMinutes: session.reminderIntervalMinutes,
        now
      })
      this.repo.logEvent('break_end', now, session.id)
    })

    run()
    this.emit({ type: 'state_changed' })
  }

  updateInterval(minutes: number, now = this.clock.now()): void {
    const session = this.repo.getOpenSession()
    if (!session) throw new EngineError('NO_SESSION', 'There is no active work session.')

    this.repo.updateSession(session.id, { reminderIntervalMinutes: minutes, updatedAt: now })
    const pending = this.repo.getPendingReminder(session.id)
    if (pending) {
      const last = this.repo.lastBoundaryAt(session.id, session.checkInAt)
      const at = nextSlot(last, minutes, now)
      this.repo.updateReminder(pending.id, { scheduledAt: at, intervalMinutes: minutes, updatedAt: now })
      this.repo.updateSession(session.id, { nextReminderAt: at, updatedAt: now })
    }
    this.emit({ type: 'state_changed' })
  }

  // --------------------------------------------------------------- reminders

  acknowledge(reminderId: number, now = this.clock.now()): void {
    const reminder = this.repo.getReminder(reminderId)
    if (!reminder) throw new EngineError('REMINDER_NOT_FOUND', 'Reminder not found.')
    if (reminder.status !== 'firing' && reminder.status !== 'acknowledged') {
      throw new EngineError('REMINDER_NOT_RINGING', 'This reminder is no longer active.')
    }
    this.repo.updateReminder(reminderId, {
      status: 'acknowledged',
      acknowledgedAt: reminder.acknowledgedAt ?? now,
      updatedAt: now
    })
    const activity = this.repo.getActivityByReminder(reminderId)
    if (activity && activity.status === 'pending' && activity.entryDeadlineAt === null) {
      this.repo.updateActivity(activity.id, {
        entryDeadlineAt: now + AUTO_SAVE_GRACE_MS,
        updatedAt: now
      })
    }
    this.ringing = null
    this.emit({ type: 'alarm_stop' })
    this.emit({ type: 'state_changed' })
  }

  saveActivity(id: number, description: string, now = this.clock.now()): void {
    const activity = this.repo.getActivity(id)
    if (!activity) throw new EngineError('ACTIVITY_NOT_FOUND', 'Activity not found.')
    if (!description.trim()) throw new EngineError('DESCRIPTION_REQUIRED', 'Describe what you worked on first.')
    if (activity.status !== 'pending' && activity.status !== 'missed') {
      throw new EngineError('ACTIVITY_CLOSED', 'This activity is already saved.')
    }

    const run = this.conn.sqlite.transaction(() => {
      this.repo.updateActivity(id, {
        description: description.trim(),
        status: 'saved',
        entryDeadlineAt: null,
        entryCompletedAt: now,
        isAutoGenerated: false,
        isEdited: activity.status === 'missed',
        source: activity.status === 'missed' ? 'recovery' : 'manual',
        updatedAt: now
      })
      if (activity.reminderId) {
        this.repo.updateReminder(activity.reminderId, { status: 'completed', updatedAt: now })
      }
      const session = this.repo.getSession(activity.sessionId)
      if (session) this.repo.updateSession(session.id, { consecutiveTimeouts: 0, updatedAt: now })
      this.repo.logEvent('activity_saved', now, activity.sessionId, `activity ${id}`)
    })

    run()
    this.emit({ type: 'state_changed' })
  }

  editActivity(id: number, description: string, now = this.clock.now()): void {
    const activity = this.repo.getActivity(id)
    if (!activity) throw new EngineError('ACTIVITY_NOT_FOUND', 'Activity not found.')
    this.repo.updateActivity(id, {
      description: description.trim(),
      isEdited: true,
      updatedAt: now
    })
    this.emit({ type: 'state_changed' })
  }

  /** Auto-saves one entry exactly at its deadline. Never extends the period. */
  autoSaveActivity(id: number, deadline: number): void {
    const activity = this.repo.getActivity(id)
    if (!activity || activity.status !== 'pending') return

    const session = this.repo.getSession(activity.sessionId)
    const run = this.conn.sqlite.transaction((): { frozen: boolean; timeouts: number } => {
      this.repo.updateActivity(id, {
        status: 'auto_timeout',
        description: AUTO_SAVE_TEXT,
        isAutoGenerated: true,
        entryDeadlineAt: null,
        entryCompletedAt: deadline,
        source: 'auto_timeout',
        updatedAt: deadline
      })
      if (activity.reminderId) {
        this.repo.updateReminder(activity.reminderId, { status: 'expired', updatedAt: deadline })
      }
      if (!session) return { frozen: false, timeouts: 0 }
      const timeouts = session.consecutiveTimeouts + 1
      const threshold = this.settings().staleAfterTimeouts
      const freeze = timeouts >= threshold && session.pauseReason === null && session.status === 'active'
      if (freeze) {
        this.repo.cancelPendingReminders(session.id, 'cancelled', deadline)
      }
      this.repo.updateSession(session.id, {
        consecutiveTimeouts: timeouts,
        ...(freeze ? { pauseReason: 'stale', nextReminderAt: null } : {}),
        updatedAt: deadline
      })
      this.repo.logEvent('activity_auto_saved', deadline, session.id, `activity ${id}`)
      if (freeze) this.repo.logEvent('stale_freeze', deadline, session.id, `${timeouts} timeouts`)
      return { frozen: freeze, timeouts }
    })

    const result = run()
    this.emit({ type: 'auto_saved', activityId: id })
    if (result.frozen) this.emit({ type: 'frozen' })
    this.emit({ type: 'state_changed' })
  }

  private autoSaveOverdue(now: number): void {
    const session = this.repo.getOpenSession()
    if (!session) return
    for (const activity of this.repo.listPendingActivities(session.id)) {
      if (activity.entryDeadlineAt !== null && activity.entryDeadlineAt <= now) {
        this.autoSaveActivity(activity.id, activity.entryDeadlineAt)
      }
    }
  }

  // --------------------------------------------------------------- recovery

  reconcile(input: ReconcilePayload, now = this.clock.now()): void {
    const session = this.repo.getOpenSession()
    if (!session) throw new EngineError('NO_SESSION', 'There is no active work session.')
    const missed = this.repo.listMissedActivities(session.id)
    if (!missed.length) {
      this.continueAfterReview(now)
      return
    }

    const first = missed[0]
    const last = missed[missed.length - 1]
    const run = this.conn.sqlite.transaction(() => {
      if (input.mode === 'away') {
        this.repo.deleteActivities(missed.map((row) => row.id))
        this.repo.insertBreak({
          sessionId: session.id,
          kind: 'system_gap',
          startedAt: first.periodStartAt,
          endedAt: last.periodEndAt,
          description: 'Computer unavailable',
          now
        })
      } else if (input.mode === 'perSlot' && input.entries?.length) {
        const byId = new Map(input.entries.map((entry) => [entry.activityId, entry.description]))
        for (const row of missed) {
          const text = byId.get(row.id)
          this.repo.updateActivity(row.id, {
            description: (text ?? AUTO_SAVE_TEXT).trim() || AUTO_SAVE_TEXT,
            status: 'saved',
            source: 'recovery',
            isAutoGenerated: !text,
            entryCompletedAt: now,
            updatedAt: now
          })
        }
      } else {
        this.repo.deleteActivities(missed.map((row) => row.id))
        this.repo.insertActivity({
          sessionId: session.id,
          reminderId: null,
          description: (input.description ?? '').trim() || AUTO_SAVE_TEXT,
          periodStartAt: first.periodStartAt,
          periodEndAt: last.periodEndAt,
          reminderAt: null,
          entryDeadlineAt: null,
          status: (input.description ?? '').trim() ? 'saved' : 'auto_timeout',
          isAutoGenerated: !(input.description ?? '').trim(),
          source: 'recovery',
          now
        })
      }

      this.repo.cancelPendingReminders(session.id, 'cancelled', now)
      const nextAt = now + session.reminderIntervalMinutes * MINUTE
      this.repo.insertReminder({
        sessionId: session.id,
        scheduledAt: nextAt,
        status: 'scheduled',
        intervalMinutes: session.reminderIntervalMinutes,
        now
      })
      this.repo.updateSession(session.id, {
        pauseReason: null,
        scheduleAnchorAt: now,
        nextReminderAt: nextAt,
        consecutiveTimeouts: 0,
        updatedAt: now
      })
      this.repo.logEvent('reconciled', now, session.id, input.mode)
    })

    run()
    this.emit({ type: 'state_changed' })
  }

  continueAfterReview(now = this.clock.now()): void {
    const session = this.repo.getOpenSession()
    if (!session) throw new EngineError('NO_SESSION', 'There is no active work session.')
    const nextAt = now + session.reminderIntervalMinutes * MINUTE
    const run = this.conn.sqlite.transaction(() => {
      this.repo.cancelPendingReminders(session.id, 'cancelled', now)
      this.repo.insertReminder({
        sessionId: session.id,
        scheduledAt: nextAt,
        status: 'scheduled',
        intervalMinutes: session.reminderIntervalMinutes,
        now
      })
      this.repo.updateSession(session.id, {
        pauseReason: null,
        scheduleAnchorAt: now,
        nextReminderAt: nextAt,
        consecutiveTimeouts: 0,
        updatedAt: now
      })
      this.repo.logEvent('review_continued', now, session.id)
    })
    run()
    this.emit({ type: 'state_changed' })
  }

  /** Marks every slot that came due while the machine/app was unavailable. */
  catchUp(now = this.clock.now()): void {
    const session = this.repo.getOpenSession()
    if (!session || session.status !== 'active' || session.pauseReason) return

    const pending = this.repo.getPendingReminder(session.id)
    const boundary = this.repo.lastBoundaryAt(session.id, session.checkInAt)
    let cursor = boundary

    const run = this.conn.sqlite.transaction(() => {
      if (pending && now - pending.scheduledAt > FIRE_GRACE_MS) {
        this.repo.updateReminder(pending.id, { status: 'missed', updatedAt: now })
        this.repo.insertActivity({
          sessionId: session.id,
          reminderId: pending.id,
          description: '',
          periodStartAt: Math.max(boundary, pending.scheduledAt - pending.intervalMinutes * MINUTE),
          periodEndAt: pending.scheduledAt,
          reminderAt: pending.scheduledAt,
          entryDeadlineAt: null,
          status: 'missed',
          isAutoGenerated: false,
          source: 'recovery',
          now
        })
        cursor = pending.scheduledAt
      } else if (pending && pending.scheduledAt > now) {
        this.repo.updateSession(session.id, { nextReminderAt: pending.scheduledAt, updatedAt: now })
        return
      }

      const intervalMinutes = session.reminderIntervalMinutes
      const slots = slotsBetween(cursor, intervalMinutes, cursor, now, RECONCILE_MAX_SLOTS)
      let created = 0
      let previous = cursor
      for (const slot of slots) {
        if (this.repo.findReminderAt(session.id, slot)) {
          previous = slot
          continue
        }
        const reminder = this.repo.insertReminder({
          sessionId: session.id,
          scheduledAt: slot,
          status: 'missed',
          intervalMinutes,
          now,
          note: 'missed while unavailable'
        })
        this.repo.insertActivity({
          sessionId: session.id,
          reminderId: reminder.id,
          description: '',
          periodStartAt: previous,
          periodEndAt: slot,
          reminderAt: slot,
          entryDeadlineAt: null,
          status: 'missed',
          isAutoGenerated: false,
          source: 'recovery',
          now
        })
        previous = slot
        created += 1
      }

      if (created > 0) {
        this.repo.cancelPendingReminders(session.id, 'cancelled', now)
        this.repo.updateSession(session.id, {
          pauseReason: 'reconciling',
          nextReminderAt: null,
          updatedAt: now
        })
        this.repo.logEvent('missed_intervals', now, session.id, `${created} intervals`)
      } else {
        const last = this.repo.lastBoundaryAt(session.id, session.checkInAt)
        this.ensureSchedule(session, now, last)
      }
    })

    run()
    if (this.repo.getOpenSession()?.pauseReason === 'reconciling') {
      this.emit({ type: 'review_needed' })
    }
    this.emit({ type: 'state_changed' })
  }

  private ensureSchedule(session: SessionDbRow, now: number, boundaryAt?: number): void {
    if (session.pauseReason) return
    const pending = this.repo.getPendingReminder(session.id)
    if (pending) {
      if (pending.scheduledAt !== session.nextReminderAt) {
        this.repo.updateSession(session.id, { nextReminderAt: pending.scheduledAt, updatedAt: now })
      }
      return
    }
    const boundary = boundaryAt ?? this.repo.lastBoundaryAt(session.id, session.checkInAt)
    const at = nextSlot(boundary, session.reminderIntervalMinutes, now)
    this.repo.insertReminder({
      sessionId: session.id,
      scheduledAt: at,
      status: 'scheduled',
      intervalMinutes: session.reminderIntervalMinutes,
      now
    })
    this.repo.updateSession(session.id, { nextReminderAt: at, updatedAt: now })
  }

  private fire(now: number): boolean {
    const session = this.repo.getOpenSession()
    if (!session || session.pauseReason) return false
    const pending = this.repo.getPendingReminder(session.id)
    if (!pending || pending.scheduledAt > now) return false

    if (now - pending.scheduledAt > FIRE_GRACE_MS) {
      this.catchUp(now)
      return false
    }

    const boundary = this.repo.lastBoundaryAt(session.id, session.checkInAt)
    if (!this.repo.claimReminder(pending.id, now)) return false

    const periodStart = Math.min(
      pending.scheduledAt - 1000,
      Math.max(boundary, pending.scheduledAt - pending.intervalMinutes * MINUTE)
    )

    const run = this.conn.sqlite.transaction(() => {
      this.repo.insertActivity({
        sessionId: session.id,
        reminderId: pending.id,
        description: '',
        periodStartAt: periodStart,
        periodEndAt: pending.scheduledAt,
        reminderAt: pending.scheduledAt,
        entryDeadlineAt: null,
        status: 'pending',
        isAutoGenerated: false,
        source: 'manual',
        now
      })

      const nextAt = pending.scheduledAt + pending.intervalMinutes * MINUTE
      this.repo.cancelPendingReminders(session.id, 'cancelled', now)
      this.repo.insertReminder({
        sessionId: session.id,
        scheduledAt: nextAt,
        status: 'scheduled',
        intervalMinutes: pending.intervalMinutes,
        now
      })
      this.repo.updateSession(session.id, { nextReminderAt: nextAt, updatedAt: now })
      this.repo.logEvent('reminder_fired', now, session.id, `scheduled ${pending.scheduledAt}`)
    })

    run()

    const activity = this.repo.getActivityByReminder(pending.id)
    if (!activity) return false
    this.ringing = {
      reminderId: pending.id,
      activityId: activity.id,
      scheduledAt: pending.scheduledAt,
      triggeredAt: now,
      pendingCount: this.repo.listPendingActivities(session.id).length
    }
    const payload: AlarmPayload = {
      reminderId: pending.id,
      activityId: activity.id,
      scheduledAt: pending.scheduledAt,
      triggeredAt: now,
      pendingCount: this.ringing.pendingCount,
      plannedMinutes: session.expectedDurationMinutes,
      intervalMinutes: pending.intervalMinutes
    }
    this.emit({ type: 'fired', payload })
    this.emit({ type: 'state_changed' })
    return true
  }

  /** Runs every few seconds from the main process. Timers are hints; the DB grid is truth. */
  tick(now = this.clock.now()): void {
    const mono = this.clock.monotonic()
    if (this.lastWall) {
      const wallDelta = now - this.lastWall
      const monoDelta = mono - this.lastMono
      if (Math.abs(wallDelta - monoDelta) > CLOCK_DRIFT_MS) {
        this.repo.logEvent('clock_shift', now, undefined, `${Math.round(wallDelta - monoDelta)} ms drift`)
        this.handleClockShift(now)
      }
    }
    this.lastWall = now
    this.lastMono = mono

    if (now - this.lastHeartbeat >= HEARTBEAT_INTERVAL_MS) {
      this.lastHeartbeat = now
      this.repo.heartbeat(now, this.repo.getOpenSession()?.id)
    }

    const session = this.repo.getOpenSession()
    if (!session) return

    this.autoSaveOverdue(now)

    const current = this.repo.getOpenSession()
    if (!current) return
    if (current.pauseReason) return

    this.checkTarget(current, now)
    if (current.nextReminderAt === null) {
      this.ensureSchedule(current, now)
      return
    }
    if (current.nextReminderAt <= now) this.fire(now)
  }

  private handleClockShift(now: number): void {
    const session = this.repo.getOpenSession()
    if (!session || session.pauseReason) return
    const pending = this.repo.getPendingReminder(session.id)
    if (!pending) return
    const interval = session.reminderIntervalMinutes * MINUTE
    if (pending.scheduledAt > now + interval) {
      const last = this.repo.lastBoundaryAt(session.id, session.checkInAt)
      const at = nextSlot(last, session.reminderIntervalMinutes, now)
      this.repo.updateReminder(pending.id, { scheduledAt: at, updatedAt: now })
      this.repo.updateSession(session.id, { nextReminderAt: at, updatedAt: now })
      this.repo.logEvent('schedule_recomputed', now, session.id)
    }
    this.emit({ type: 'state_changed' })
  }

  private checkTarget(session: SessionDbRow, now: number): void {
    if (session.targetReachedAt !== null) return
    const breaks = this.repo.listBreaks(session.id).map((row) => toBreakDTO(row, now))
    const net = netMs(session.checkInAt, now, breaks)
    if (net < session.expectedDurationMinutes * MINUTE) return
    this.repo.updateSession(session.id, {
      targetReachedAt: now,
      targetNotifiedAt: now,
      updatedAt: now
    })
    this.repo.logEvent('target_reached', now, session.id)
    this.emit({ type: 'target_reached', at: now })
    this.emit({ type: 'state_changed' })
  }

  /**
   * Repairs scheduling after a crash without inventing alarms: a missing pending
   * row is re-armed; a stale one is moved to missed recovery.
   */
  repair(now = this.clock.now()): void {
    const session = this.repo.getOpenSession()
    if (!session) return
    if (session.pauseReason) return
    const pending = this.repo.getPendingReminder(session.id)
    if (!pending) {
      this.ensureSchedule(session, now)
      return
    }
    if (now - pending.scheduledAt > FIRE_GRACE_MS) this.catchUp(now)
  }

  // ---------------------------------------------------------------- snapshot

  private toSessionRow(row: SessionDbRow): SessionRow {
    return {
      id: row.id,
      sessionDate: row.sessionDate,
      checkInAt: row.checkInAt,
      checkOutAt: row.checkOutAt ?? null,
      expectedDurationMinutes: row.expectedDurationMinutes,
      reminderIntervalMinutes: row.reminderIntervalMinutes,
      actualSessionDurationMinutes: row.actualSessionDurationMinutes ?? null,
      totalBreakDurationMinutes: row.totalBreakDurationMinutes,
      unavailableDurationMinutes: row.unavailableDurationMinutes,
      netWorkingDurationMinutes: row.netWorkingDurationMinutes ?? null,
      status: row.status as SessionRow['status'],
      pauseReason: (row.pauseReason as SessionRow['pauseReason']) ?? null,
      scheduleAnchorAt: row.scheduleAnchorAt,
      nextReminderAt: row.nextReminderAt ?? null,
      targetReachedAt: row.targetReachedAt ?? null,
      targetNotifiedAt: row.targetNotifiedAt ?? null,
      consecutiveTimeouts: row.consecutiveTimeouts,
      lastHeartbeatAt: row.lastHeartbeatAt ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt
    }
  }

  private buildSummary(session: SessionDbRow, now: number): SessionSummary {
    const breaks = this.repo.listBreaks(session.id).map((row) => toBreakDTO(row, now))
    const end = session.checkOutAt ?? now
    const elapsed = Math.max(0, end - session.checkInAt)
    const breakMs = sumBreaks(breaks, now, 'break')
    const unavailableMs = sumBreaks(breaks, now, 'system_gap')
    const net = Math.max(0, elapsed - breakMs - unavailableMs)
    const openBreak = breaks.find((record) => record.endedAt === null) ?? null
    return {
      id: session.id,
      sessionDate: session.sessionDate,
      checkInAt: session.checkInAt,
      checkOutAt: session.checkOutAt ?? null,
      expectedDurationMinutes: session.expectedDurationMinutes,
      reminderIntervalMinutes: session.reminderIntervalMinutes,
      status: session.status as SessionSummary['status'],
      pauseReason: (session.pauseReason as SessionSummary['pauseReason']) ?? null,
      scheduleAnchorAt: session.scheduleAnchorAt,
      nextReminderAt: session.nextReminderAt ?? null,
      targetReachedAt: session.targetReachedAt ?? null,
      elapsedMs: elapsed,
      breakMs,
      unavailableMs,
      netMs: net,
      onBreak: openBreak !== null && openBreak.kind === 'break',
      openBreak: openBreak && openBreak.kind === 'break' ? openBreak : null,
      projectedTargetAt:
        session.status === 'active' ? projectedTargetAt(net, session.expectedDurationMinutes, now) : null,
      consecutiveTimeouts: session.consecutiveTimeouts
    }
  }

  snapshot(now = this.clock.now()): Snapshot {
    const settings = this.repo.getSettings()
    const open = this.repo.getOpenSession()
    const today = localDate(now)
    const sessionRow = open ?? this.repo.getSessionByDate(today)
    const breaks = sessionRow ? this.repo.listBreaks(sessionRow.id).map((row) => toBreakDTO(row, now)) : []
    const activities: ActivityDTO[] = sessionRow
      ? this.repo.listActivities(sessionRow.id).map(toActivityDTO)
      : []
    const pendingRows = open ? this.repo.listPendingActivities(open.id) : []
    const pending: PendingEntry[] = pendingRows.map((row) => ({
      activity: toActivityDTO(row),
      deadlineAt: row.entryDeadlineAt ?? now + AUTO_SAVE_GRACE_MS,
      secondsRemaining: Math.max(0, Math.floor(((row.entryDeadlineAt ?? now) - now) / 1000))
    }))

    let review: ReviewState | null = null
    if (open?.pauseReason === 'stale') {
      review = { reason: 'stale', from: null, to: null, count: 0, activities: [] }
    } else if (open?.pauseReason === 'reconciling') {
      const missed = this.repo.listMissedActivities(open.id)
      review = {
        reason: 'reconciling',
        from: missed[0]?.periodStartAt ?? null,
        to: missed[missed.length - 1]?.periodEndAt ?? null,
        count: missed.length,
        activities: missed.map(toActivityDTO)
      }
    }

    let ringing: RingingState | null = null
    if (this.ringing) {
      ringing = { ...this.ringing, pendingCount: pending.length }
    }

    return {
      now,
      version: this.version,
      settings,
      session: sessionRow ? this.buildSummary(sessionRow, now) : null,
      activities,
      breaks,
      pending,
      ringing,
      review
    }
  }

  // Exposed for the alarm window, which needs the current entry even when the
  // dashboard snapshot has moved on.
  pendingEntry(activityId: number): { activity: ActivityDTO; deadlineAt: number } | null {
    const row = this.repo.getActivity(activityId)
    if (!row || row.status !== 'pending') return null
    const now = this.clock.now()
    return {
      activity: toActivityDTO(row),
      deadlineAt: row.entryDeadlineAt ?? now + AUTO_SAVE_GRACE_MS
    }
  }

  breakTotal(sessionId: number, kind: 'break' | 'system_gap' = 'break'): number {
    const now = this.clock.now()
    return this.repo
      .listBreaks(sessionId)
      .map((row) => toBreakDTO(row, now))
      .reduce((total, record) => (record.kind === kind ? total + breakDuration(record, now) : total), 0)
  }
}
