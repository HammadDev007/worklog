import { DateTime } from 'luxon'
import type { TimeFormat } from '../types'

export const MINUTE = 60_000
export const HOUR = 3_600_000
export const DAY = 86_400_000

export function systemZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

export function localDate(ts: number, zone?: string): string {
  const dt = zone ? DateTime.fromMillis(ts, { zone }) : DateTime.fromMillis(ts)
  return dt.toISODate() ?? dt.toFormat('yyyy-MM-dd')
}

export function localMonth(ts: number): string {
  return DateTime.fromMillis(ts).toFormat('yyyy-MM')
}

export function startOfLocalDay(dateISO: string, zone?: string): number {
  const dt = zone ? DateTime.fromISO(dateISO, { zone }) : DateTime.fromISO(dateISO)
  return dt.startOf('day').toMillis()
}

export function endOfLocalDay(dateISO: string, zone?: string): number {
  const dt = zone ? DateTime.fromISO(dateISO, { zone }) : DateTime.fromISO(dateISO)
  return dt.endOf('day').toMillis()
}

export function parseLocal(dateISO: string, time = '00:00'): number {
  return DateTime.fromISO(`${dateISO}T${time}`).toMillis()
}

export function formatTime(ts: number, format: TimeFormat = '12h'): string {
  return DateTime.fromMillis(ts).toFormat(format === '24h' ? 'HH:mm' : 'h:mm a')
}

export function formatClock(ts: number, format: TimeFormat = '12h'): string {
  return DateTime.fromMillis(ts).toFormat(format === '24h' ? 'HH:mm:ss' : 'h:mm:ss a')
}

export function formatDateLong(ts: number): string {
  return DateTime.fromMillis(ts).toFormat('cccc, d LLLL yyyy')
}

export function formatDateShort(ts: number): string {
  return DateTime.fromMillis(ts).toFormat('d LLL')
}

export function formatDateISO(ts: number): string {
  return DateTime.fromMillis(ts).toISODate() ?? ''
}

export function formatMonth(monthISO: string): string {
  return DateTime.fromISO(`${monthISO}-01`).toFormat('LLLL yyyy')
}

export function formatWeekday(dateISO: string): string {
  return DateTime.fromISO(dateISO).toFormat('ccc')
}

/**
 * Formats a start/end pair. When the two instants have different UTC offsets
 * (a DST boundary), the zone abbreviation is included so the range never looks
 * inverted after a fall-back transition.
 */
export function formatRange(startAt: number, endAt: number, format: TimeFormat = '12h'): string {
  const start = DateTime.fromMillis(startAt)
  const end = DateTime.fromMillis(endAt)
  if (start.offset === end.offset) {
    return `${start.toFormat(format === '24h' ? 'HH:mm' : 'h:mm a')} – ${end.toFormat(
      format === '24h' ? 'HH:mm' : 'h:mm a'
    )}`
  }
  return `${start.toFormat(format === '24h' ? 'HH:mm' : 'h:mm a')} ${start.toFormat('ZZZZ')} – ${end.toFormat(
    format === '24h' ? 'HH:mm' : 'h:mm a'
  )} ${end.toFormat('ZZZZ')}`
}

export function formatDuration(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / MINUTE))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes}m`
  if (minutes === 0) return `${hours}h`
  return `${hours}h ${minutes}m`
}

export function formatMinutes(minutes: number): string {
  return formatDuration(minutes * MINUTE)
}

export function formatDurationWords(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / MINUTE))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  const parts: string[] = []
  if (hours) parts.push(`${hours} hour${hours === 1 ? '' : 's'}`)
  if (minutes) parts.push(`${minutes} minute${minutes === 1 ? '' : 's'}`)
  return parts.length ? parts.join(' ') : '0 minutes'
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function addDaysISO(dateISO: string, days: number): string {
  return DateTime.fromISO(dateISO).plus({ days }).toISODate() ?? dateISO
}

export function startOfWeekISO(dateISO: string, weekStartsOn: 0 | 1): string {
  const dt = DateTime.fromISO(dateISO)
  const weekday = dt.weekday % 7 // 1=Mon..6=Sat, 0=Sun
  const diff = (weekday - weekStartsOn + 7) % 7
  return dt.minus({ days: diff }).toISODate() ?? dateISO
}

export function daysBetween(fromISO: string, toISO: string): string[] {
  const out: string[] = []
  let cursor = fromISO
  let guard = 0
  while (cursor <= toISO && guard < 400) {
    out.push(cursor)
    cursor = addDaysISO(cursor, 1)
    guard += 1
  }
  return out
}

export function monthRange(monthISO: string): { from: string; to: string } {
  const start = DateTime.fromISO(`${monthISO}-01`).startOf('month')
  const end = start.endOf('month')
  return {
    from: start.toISODate() ?? `${monthISO}-01`,
    to: end.toISODate() ?? `${monthISO}-28`
  }
}

export function hourOf(ts: number): number {
  return DateTime.fromMillis(ts).hour
}
