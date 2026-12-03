import type { BreakDTO } from '../types'
import { MINUTE } from './time'

export interface Interval {
  start: number
  end: number
}

/** Grid slot strictly after `now`, anchored at the start of the current work segment. */
export function nextSlot(anchorAt: number, intervalMinutes: number, now: number): number {
  const step = Math.max(1, intervalMinutes) * MINUTE
  if (now < anchorAt) return anchorAt + step
  const elapsedSlots = Math.floor((now - anchorAt) / step)
  return anchorAt + (elapsedSlots + 1) * step
}

export function slotAt(anchorAt: number, intervalMinutes: number, index: number): number {
  return anchorAt + index * Math.max(1, intervalMinutes) * MINUTE
}

/**
 * All grid slots in (fromExclusive, toInclusive]. Used to reconstruct intervals
 * that were never delivered while the machine was asleep or the app was closed.
 */
export function slotsBetween(
  anchorAt: number,
  intervalMinutes: number,
  fromExclusive: number,
  toInclusive: number,
  cap = 96
): number[] {
  const step = Math.max(1, intervalMinutes) * MINUTE
  if (toInclusive <= anchorAt) return []
  const firstIndex = Math.max(1, Math.floor((fromExclusive - anchorAt) / step) + 1)
  const lastIndex = Math.floor((toInclusive - anchorAt) / step)
  const out: number[] = []
  for (let index = firstIndex; index <= lastIndex && out.length < cap; index += 1) {
    out.push(anchorAt + index * step)
  }
  return out
}

export function breakDuration(record: BreakDTO, now: number): number {
  const end = record.endedAt ?? now
  return Math.max(0, end - record.startedAt)
}

export function sumBreaks(breaks: BreakDTO[], now: number, kind: 'break' | 'system_gap'): number {
  return breaks.reduce((total, record) => {
    if (record.kind !== kind) return total
    return total + (record.durationMs || breakDuration(record, now))
  }, 0)
}

export function elapsedMs(checkInAt: number, now: number, checkOutAt?: number | null): number {
  return Math.max(0, (checkOutAt ?? now) - checkInAt)
}

/**
 * Net tracked work: wall time minus user breaks minus periods the machine was
 * unavailable. This is the value the expected-hours target is measured against.
 */
export function netMs(
  checkInAt: number,
  now: number,
  breaks: BreakDTO[],
  checkOutAt?: number | null
): number {
  const wall = elapsedMs(checkInAt, now, checkOutAt)
  return Math.max(0, wall - sumBreaks(breaks, checkOutAt ?? now, 'break') - sumBreaks(breaks, checkOutAt ?? now, 'system_gap'))
}

export function targetReached(net: number, expectedMinutes: number): boolean {
  return net >= expectedMinutes * MINUTE
}

/** Projected completion of the expected-hours target, net of breaks. */
export function projectedTargetAt(net: number, expectedMinutes: number, now: number): number | null {
  const remaining = expectedMinutes * MINUTE - net
  if (remaining <= 0) return null
  return now + remaining
}

export function segmentStart(checkInAt: number, breaks: BreakDTO[]): number {
  const closed = breaks.filter((record) => record.endedAt !== null)
  if (!closed.length) return checkInAt
  return Math.max(checkInAt, ...closed.map((record) => record.endedAt as number))
}

export interface PeriodBounds {
  start: number
  end: number
}

/**
 * Period covered by a firing reminder. The start is the previous boundary
 * (check-in, previous reminder time, or break start), never the submit time.
 */
export function periodForSlot(
  slotAtMs: number,
  previousBoundaryAt: number,
  intervalMinutes: number
): PeriodBounds {
  const naiveStart = slotAtMs - Math.max(1, intervalMinutes) * MINUTE
  const start = Math.max(previousBoundaryAt, naiveStart)
  return { start, end: slotAtMs }
}

export function clampPeriod(start: number, end: number, now: number): { start: number; end: number } {
  const safeEnd = Math.max(start + 1000, end)
  return { start: Math.max(0, start), end: Math.min(safeEnd, Math.max(safeEnd, now)) }
}

export function overlapMs(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart))
}
