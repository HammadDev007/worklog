import { describe, expect, it } from 'vitest'
import {
  breakDuration,
  netMs,
  nextSlot,
  projectedTargetAt,
  slotsBetween,
  sumBreaks,
  targetReached
} from '../src/shared/domain/schedule'
import {
  addDaysISO,
  daysBetween,
  formatRange,
  localDate,
  monthRange,
  startOfWeekISO
} from '../src/shared/domain/time'
import type { BreakDTO } from '../src/shared/types'

const MINUTE = 60_000

function breakRecord(startedAt: number, endedAt: number | null, kind: 'break' | 'system_gap' = 'break'): BreakDTO {
  return {
    id: 1,
    sessionId: 1,
    kind,
    startedAt,
    endedAt,
    durationMinutes: endedAt ? Math.round((endedAt - startedAt) / MINUTE) : null,
    description: null,
    durationMs: (endedAt ?? startedAt) - startedAt
  }
}

describe('reminder grid', () => {
  const anchor = new Date(2026, 0, 5, 7, 30).getTime()

  it('schedules the first reminder one interval after check-in', () => {
    expect(nextSlot(anchor, 30, anchor)).toBe(anchor + 30 * MINUTE)
  })

  it('returns the next slot strictly after the current instant', () => {
    expect(nextSlot(anchor, 30, anchor + 30 * MINUTE)).toBe(anchor + 60 * MINUTE)
    expect(nextSlot(anchor, 30, anchor + 30 * MINUTE - 1)).toBe(anchor + 30 * MINUTE)
    expect(nextSlot(anchor, 30, anchor + 47 * MINUTE)).toBe(anchor + 60 * MINUTE)
  })

  it('keeps the original cadence when an entry is answered late', () => {
    const slot = anchor + 30 * MINUTE
    const answeredAt = slot + 7 * MINUTE
    expect(nextSlot(anchor, 30, answeredAt)).toBe(anchor + 60 * MINUTE)
  })

  it('enumerates only due slots in a recovery window', () => {
    const slots = slotsBetween(anchor, 30, anchor, anchor + 120 * MINUTE)
    expect(slots).toEqual([
      anchor + 30 * MINUTE,
      anchor + 60 * MINUTE,
      anchor + 90 * MINUTE,
      anchor + 120 * MINUTE
    ])
  })

  it('does not generate slots when the window is empty', () => {
    expect(slotsBetween(anchor, 30, anchor, anchor + 10 * MINUTE)).toEqual([])
  })
})

describe('durations and targets', () => {
  const start = new Date(2026, 0, 5, 7, 30).getTime()

  it('excludes breaks and unavailable periods from net time', () => {
    const breaks = [breakRecord(start + 60 * MINUTE, start + 75 * MINUTE), breakRecord(start + 120 * MINUTE, start + 150 * MINUTE, 'system_gap')]
    const net = netMs(start, start + 240 * MINUTE, breaks)
    expect(net).toBe((240 - 15 - 30) * MINUTE)
  })

  it('counts an open break up to now', () => {
    const record = breakRecord(start + 60 * MINUTE, null)
    expect(breakDuration(record, start + 90 * MINUTE)).toBe(30 * MINUTE)
    expect(sumBreaks([record], start + 90 * MINUTE, 'break')).toBe(30 * MINUTE)
  })

  it('treats the target as reached at exactly the expected duration', () => {
    expect(targetReached(299 * MINUTE, 300)).toBe(false)
    expect(targetReached(300 * MINUTE, 300)).toBe(true)
  })

  it('projects completion from remaining net work, not wall clock', () => {
    const now = start + 120 * MINUTE
    expect(projectedTargetAt(120 * MINUTE, 300, now)).toBe(now + 180 * MINUTE)
    expect(projectedTargetAt(300 * MINUTE, 300, now)).toBeNull()
  })

  it('handles a DST fall-back interval without losing real time', () => {
    const newYorkStart = new Date('2026-11-01T05:30:00Z').getTime() // 1:30 AM EDT
    const newYorkEnd = newYorkStart + 60 * MINUTE
    expect((newYorkEnd - newYorkStart) / MINUTE).toBe(60)
    expect(localDate(newYorkStart, 'America/New_York')).toBe('2026-11-01')
    expect(localDate(newYorkEnd, 'America/New_York')).toBe('2026-11-01')
    expect(formatRange(newYorkStart, newYorkEnd, '12h')).toContain('–')
  })

  it('buckets a session by its check-in local date', () => {
    const lateNight = new Date(2026, 0, 5, 23, 50).getTime()
    expect(localDate(lateNight)).toBe('2026-01-05')
    expect(localDate(lateNight + 30 * MINUTE)).toBe('2026-01-06')
  })
})

describe('calendar helpers', () => {
  it('computes week boundaries for Monday and Sunday starts', () => {
    expect(startOfWeekISO('2026-01-07', 1)).toBe('2026-01-05')
    expect(startOfWeekISO('2026-01-07', 0)).toBe('2026-01-04')
  })

  it('enumerates inclusive day ranges', () => {
    expect(daysBetween('2026-01-30', '2026-02-02')).toEqual(['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02'])
  })

  it('handles month ends and leap years', () => {
    expect(monthRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(monthRange('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' })
    expect(addDaysISO('2026-12-31', 1)).toBe('2027-01-01')
  })
})
