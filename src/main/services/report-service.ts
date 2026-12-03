import {
  addDaysISO,
  daysBetween,
  hourOf,
  localDate,
  monthRange,
  startOfWeekISO
} from '../../shared/domain/time'
import { MINUTE } from '../../shared/constants'
import { netMs, sumBreaks } from '../../shared/domain/schedule'
import type {
  ActivityDTO,
  BreakDTO,
  DayReport,
  MonthReport,
  SearchResult,
  SettingsDTO,
  WeekReport
} from '../../shared/types'
import type { ActivityDbRow, BreakDbRow, SessionDbRow } from '../db/schema'
import { Repo, toActivityDTO, toBreakDTO } from '../db/repositories'
import type { Clock } from './engine'

export interface SearchOptions {
  text?: string
  from?: string
  to?: string
  limit?: number
}

export class ReportService {
  constructor(
    private readonly repo: Repo,
    private readonly clock: Clock
  ) {}

  private buildDay(
    date: string,
    session: SessionDbRow | null,
    activities: ActivityDbRow[],
    breaks: BreakDbRow[],
    now: number
  ): DayReport {
    if (!session) {
      return {
        date,
        sessionId: null,
        checkInAt: null,
        checkOutAt: null,
        expectedMinutes: 0,
        sessionMinutes: 0,
        breakMinutes: 0,
        unavailableMinutes: 0,
        netMinutes: 0,
        targetReached: false,
        activityCount: 0,
        missingCount: 0,
        status: 'none',
        activities: [],
        breaks: []
      }
    }

    const breakDtos = breaks.map((row) => toBreakDTO(row, now))
    const end = session.checkOutAt ?? now
    const sessionMinutes = Math.max(0, Math.round((end - session.checkInAt) / MINUTE))
    const breakMs = sumBreaks(breakDtos, now, 'break')
    const unavailableMs = sumBreaks(breakDtos, now, 'system_gap')
    const net = netMs(session.checkInAt, now, breakDtos, session.checkOutAt)
    const activityDtos = activities.map(toActivityDTO)
    const recorded = activityDtos.filter((row) => row.status === 'saved' || row.status === 'auto_timeout')
    const missing = activityDtos.filter(
      (row) => row.status === 'missed' || (row.status === 'unaccounted' && !row.description.trim())
    )

    return {
      date,
      sessionId: session.id,
      checkInAt: session.checkInAt,
      checkOutAt: session.checkOutAt ?? null,
      expectedMinutes: session.expectedDurationMinutes,
      sessionMinutes,
      breakMinutes: Math.round(breakMs / MINUTE),
      unavailableMinutes: Math.round(unavailableMs / MINUTE),
      netMinutes: Math.round(net / MINUTE),
      targetReached:
        session.targetReachedAt !== null || net >= session.expectedDurationMinutes * MINUTE,
      activityCount: recorded.length,
      missingCount: missing.length,
      status: session.status === 'completed' ? 'completed' : 'active',
      activities: activityDtos,
      breaks: breakDtos
    }
  }

  day(date: string): DayReport {
    const now = this.clock.now()
    const session = this.repo.getSessionByDate(date) ?? null
    if (!session) return this.buildDay(date, null, [], [], now)
    return this.buildDay(
      date,
      session,
      this.repo.listActivities(session.id),
      this.repo.listBreaks(session.id),
      now
    )
  }

  range(from: string, to: string): DayReport[] {
    const now = this.clock.now()
    const sessions = this.repo.listSessionsBetween(from, to)
    const activities = this.repo.listActivitiesBetween(from, to)
    const breaks = this.repo.listBreaksBetween(from, to)

    const sessionByDate = new Map(sessions.map((session) => [session.sessionDate, session]))
    const activitiesBySession = new Map<number, ActivityDbRow[]>()
    const breaksBySession = new Map<number, BreakDbRow[]>()

    for (const item of activities) {
      const list = activitiesBySession.get(item.activity.sessionId) ?? []
      list.push(item.activity)
      activitiesBySession.set(item.activity.sessionId, list)
    }
    for (const item of breaks) {
      const list = breaksBySession.get(item.record.sessionId) ?? []
      list.push(item.record)
      breaksBySession.set(item.record.sessionId, list)
    }

    return daysBetween(from, to).map((date) => {
      const session = sessionByDate.get(date) ?? null
      if (!session) return this.buildDay(date, null, [], [], now)
      return this.buildDay(
        date,
        session,
        activitiesBySession.get(session.id) ?? [],
        breaksBySession.get(session.id) ?? [],
        now
      )
    })
  }

  week(date: string): WeekReport {
    const settings = this.repo.getSettings()
    const from = startOfWeekISO(date, settings.weekStartsOn)
    const to = addDaysISO(from, 6)
    const days = this.range(from, to)
    return this.buildWeek(from, to, days)
  }

  private buildWeek(from: string, to: string, days: DayReport[]): WeekReport {
    const working = days.filter((day) => day.sessionId !== null)
    const totalNetMinutes = working.reduce((sum, day) => sum + day.netMinutes, 0)
    return {
      from,
      to,
      days,
      totalNetMinutes,
      totalBreakMinutes: working.reduce((sum, day) => sum + day.breakMinutes, 0),
      totalExpectedMinutes: working.reduce((sum, day) => sum + day.expectedMinutes, 0),
      totalSessionMinutes: working.reduce((sum, day) => sum + day.sessionMinutes, 0),
      sessions: working.length,
      averageNetMinutes: working.length ? Math.round(totalNetMinutes / working.length) : 0,
      activityCount: working.reduce((sum, day) => sum + day.activityCount, 0),
      averageActivitiesPerDay: working.length
        ? Math.round((working.reduce((sum, day) => sum + day.activityCount, 0) / working.length) * 10) / 10
        : 0
    }
  }

  month(month: string): MonthReport {
    const { from, to } = monthRange(month)
    const days = this.range(from, to)
    const working = days.filter((day) => day.sessionId !== null)
    const totalNetMinutes = working.reduce((sum, day) => sum + day.netMinutes, 0)
    const sorted = [...working].sort((a, b) => a.netMinutes - b.netMinutes)
    const hourCounts = new Array<number>(24).fill(0)
    for (const day of working) {
      for (const activity of day.activities) {
        if (activity.status === 'saved' || activity.status === 'auto_timeout') {
          hourCounts[hourOf(activity.periodStartAt)] += 1
        }
      }
    }

    return {
      month,
      from,
      to,
      days,
      totalNetMinutes,
      totalBreakMinutes: working.reduce((sum, day) => sum + day.breakMinutes, 0),
      totalExpectedMinutes: working.reduce((sum, day) => sum + day.expectedMinutes, 0),
      workingDays: working.length,
      averageNetMinutes: working.length ? Math.round(totalNetMinutes / working.length) : 0,
      longestDay: sorted.length ? sorted[sorted.length - 1] : null,
      shortestDay: sorted.length ? sorted[0] : null,
      activityCount: working.reduce((sum, day) => sum + day.activityCount, 0),
      hourBuckets: hourCounts.map((count, hour) => ({ hour, count }))
    }
  }

  weekFromDays(days: DayReport[], settings: SettingsDTO, from: string): WeekReport {
    const to = addDaysISO(from, 6)
    const selected = days.filter((day) => day.date >= from && day.date <= to)
    void settings
    return this.buildWeek(from, to, selected)
  }

  search(options: SearchOptions): SearchResult[] {
    const now = this.clock.now()
    const to = options.to ?? localDate(now)
    const from = options.from ?? addDaysISO(to, -365)
    const limit = options.limit ?? 200
    const text = options.text?.trim()

    if (text) {
      const ids = this.repo.searchActivityIds(text, from, to, limit)
      const results: SearchResult[] = []
      for (const id of ids) {
        const row = this.repo.getActivity(id)
        if (!row) continue
        const session = this.repo.getSession(row.sessionId)
        results.push({ activity: toActivityDTO(row), sessionDate: session?.sessionDate ?? from })
      }
      return results
    }

    return this.repo
      .listActivitiesBetween(from, to, limit)
      .filter((item) => item.activity.status !== 'voided')
      .reverse()
      .map((item) => ({ activity: toActivityDTO(item.activity), sessionDate: item.sessionDate }))
  }

  activitiesFor(date: string): ActivityDTO[] {
    const session = this.repo.getSessionByDate(date)
    if (!session) return []
    return this.repo.listActivities(session.id).map(toActivityDTO)
  }

  breaksFor(date: string): BreakDTO[] {
    const now = this.clock.now()
    const session = this.repo.getSessionByDate(date)
    if (!session) return []
    return this.repo.listBreaks(session.id).map((row) => toBreakDTO(row, now))
  }
}
