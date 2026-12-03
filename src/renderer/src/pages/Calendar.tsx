import { useEffect, useMemo, useState } from 'react'
import { DateTime } from 'luxon'
import { ChevronLeft, ChevronRight, PencilLine } from 'lucide-react'
import type { ActivityDTO, DayReport, MonthReport } from '@shared/types'
import { formatDuration, formatMinutes, formatTime } from '@shared/domain/time'
import { useAppStore, toast } from '../store'
import { errorMessage, unwrap } from '../lib/api'
import { Badge, Button, Card, EmptyState, Spinner, cn } from '../components/ui'
import { ActivityDialog } from '../components/dialogs'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function Calendar(): React.ReactElement {
  const snapshot = useAppStore((state) => state.snapshot)
  const fmt = snapshot?.settings.timeFormat ?? '12h'
  const weekStartsOn = snapshot?.settings.weekStartsOn ?? 1
  const today = DateTime.now().toISODate() ?? ''
  const [month, setMonth] = useState(DateTime.now().toFormat('yyyy-MM'))
  const [report, setReport] = useState<MonthReport | null>(null)
  const [selected, setSelected] = useState(today)
  const [day, setDay] = useState<DayReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<ActivityDTO | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    unwrap(window.worklog.month(month))
      .then((value) => {
        if (active) setReport(value)
      })
      .catch((error) => {
        if (active) toast.error(errorMessage(error))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [month])

  useEffect(() => {
    let active = true
    unwrap(window.worklog.daily(selected))
      .then((value) => {
        if (active) setDay(value)
      })
      .catch((error) => {
        if (active) toast.error(errorMessage(error))
      })
    return () => {
      active = false
    }
  }, [selected])

  const byDate = useMemo(() => new Map((report?.days ?? []).map((item) => [item.date, item])), [report])

  const cells = useMemo(() => {
    const first = DateTime.fromISO(`${month}-01`)
    const offset = (first.weekday % 7 - weekStartsOn + 7) % 7
    const daysInMonth = first.daysInMonth ?? 30
    const items: Array<string | null> = Array.from({ length: offset }, () => null)
    for (let index = 1; index <= daysInMonth; index += 1) {
      items.push(`${month}-${String(index).padStart(2, '0')}`)
    }
    while (items.length % 7 !== 0) items.push(null)
    return items
  }, [month, weekStartsOn])

  const labels = weekStartsOn === 1 ? WEEKDAYS : ['Sun', ...WEEKDAYS.slice(0, 6)]

  const shiftMonth = (delta: number): void => {
    const next = DateTime.fromISO(`${month}-01`).plus({ months: delta })
    const nextMonth = next.toFormat('yyyy-MM')
    setMonth(nextMonth)
    setSelected(nextMonth === DateTime.now().toFormat('yyyy-MM') ? today : `${nextMonth}-01`)
  }

  const summary = useMemo(() => {
    const working = (report?.days ?? []).filter((item) => item.sessionId)
    return {
      days: working.length,
      net: working.reduce((sum, item) => sum + item.netMinutes, 0),
      average: working.length
        ? Math.round(working.reduce((sum, item) => sum + item.netMinutes, 0) / working.length)
        : 0
    }
  }, [report])

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.03em]">Calendar</h1>
          <p className="mt-1 text-[12.5px] text-muted">Browse worked days and reopen any recorded interval.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => shiftMonth(-1)} aria-label="Previous month">
            <ChevronLeft size={16} />
          </Button>
          <div className="min-w-[150px] text-center text-[13px] font-semibold">
            {DateTime.fromISO(`${month}-01`).toFormat('LLLL yyyy')}
          </div>
          <Button variant="ghost" size="sm" onClick={() => shiftMonth(1)} aria-label="Next month">
            <ChevronRight size={16} />
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setMonth(DateTime.now().toFormat('yyyy-MM'))
              setSelected(today)
            }}
          >
            Today
          </Button>
        </div>
      </header>

      <div className="grid gap-4 xl:grid-cols-[1.55fr_1fr]">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-border bg-surface-2/50 px-4 py-2.5 text-[11px] text-muted">
            <span>
              {summary.days} working day{summary.days === 1 ? '' : 's'} · {formatMinutes(summary.net)}
            </span>
            <span>Average {formatMinutes(summary.average)}</span>
          </div>
          <div className="grid grid-cols-7 border-b border-border bg-surface-2/30">
            {labels.map((label) => (
              <div key={label} className="px-2 py-2 text-center text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
                {label}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {cells.map((date, index) => {
              if (!date) {
                return <div key={`empty-${index}`} className="h-[78px] border-b border-r border-border bg-surface-2/20 last:border-r-0" />
              }
              const entry = byDate.get(date)
              const isToday = date === today
              const isSelected = date === selected
              const net = entry?.netMinutes ?? 0
              return (
                <button
                  key={date}
                  type="button"
                  onClick={() => setSelected(date)}
                  className={cn(
                    'focus-ring relative h-[78px] border-b border-r border-border p-2 text-left transition-colors last:border-r-0 hover:bg-surface-2',
                    isSelected && 'bg-accent-soft/60',
                    !entry?.sessionId && 'text-faint'
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={cn(
                        'grid h-[22px] min-w-[22px] place-items-center rounded-full px-1 text-[11.5px] tabular-nums',
                        isToday ? 'bg-accent font-semibold text-white' : 'text-muted'
                      )}
                    >
                      {Number(date.slice(-2))}
                    </span>
                    {entry?.targetReached ? <span className="h-1.5 w-1.5 rounded-full bg-success" /> : null}
                  </div>
                  {entry?.sessionId ? (
                    <div className="mt-1.5">
                      <div className="text-[11.5px] font-semibold tabular-nums text-text">{formatDuration(net * 60000)}</div>
                      <div className="text-[9.5px] text-faint">{entry.activityCount} entries</div>
                    </div>
                  ) : null}
                </button>
              )
            })}
          </div>
        </Card>

        <Card className="min-h-[380px] p-5">
          {loading && !report ? <Spinner /> : null}
          {day ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[14px] font-semibold tracking-[-0.01em]">
                    {DateTime.fromISO(day.date).toFormat('cccc, d LLLL')}
                  </h2>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    {day.sessionId
                      ? `${day.checkInAt ? formatTime(day.checkInAt, fmt) : '—'} – ${
                          day.checkOutAt ? formatTime(day.checkOutAt, fmt) : 'in progress'
                        }`
                      : 'No session'}
                  </p>
                </div>
                {day.sessionId ? (
                  <Badge tone={day.targetReached ? 'success' : day.status === 'active' ? 'accent' : 'neutral'}>
                    {day.targetReached ? 'Target met' : day.status === 'active' ? 'Active' : 'Closed'}
                  </Badge>
                ) : null}
              </div>

              {day.sessionId ? (
                <>
                  <dl className="mt-4 space-y-2 text-[12.5px]">
                    <div className="flex justify-between">
                      <dt className="text-muted">Net worked</dt>
                      <dd className="font-semibold tabular-nums">{formatMinutes(day.netMinutes)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted">Session</dt>
                      <dd className="tabular-nums">{formatMinutes(day.sessionMinutes)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted">Breaks</dt>
                      <dd className="tabular-nums">{formatMinutes(day.breakMinutes)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted">Expected</dt>
                      <dd className="tabular-nums">{formatMinutes(day.expectedMinutes)}</dd>
                    </div>
                  </dl>

                  <div className="mt-4 border-t border-border pt-3">
                    <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">Activities</div>
                    <div className="max-h-[300px] space-y-1.5 overflow-y-auto pr-1">
                      {day.activities.length ? (
                        day.activities.map((activity) => (
                          <div key={activity.id} className="group rounded-lg px-1.5 py-1.5 hover:bg-surface-2">
                            <div className="flex items-center justify-between gap-2 text-[10.5px] tabular-nums text-faint">
                              <span>
                                {formatTime(activity.periodStartAt, fmt)} – {formatTime(activity.periodEndAt, fmt)}
                              </span>
                              {activity.status === 'auto_timeout' ? (
                                <span>auto</span>
                              ) : activity.isEdited ? (
                                <span>edited</span>
                              ) : null}
                            </div>
                            <div className="flex items-start gap-2">
                              <span className={cn('flex-1 text-[12px] leading-snug', !activity.description && 'italic text-faint')}>
                                {activity.description || 'No activity reported'}
                              </span>
                              <button
                                type="button"
                                onClick={() => setEditing(activity)}
                                className="focus-ring mt-0.5 h-6 w-6 shrink-0 rounded text-faint opacity-0 hover:bg-surface-3 hover:text-text group-hover:opacity-100"
                                aria-label="Edit activity"
                              >
                                <PencilLine size={12} className="mx-auto" />
                              </button>
                            </div>
                          </div>
                        ))
                      ) : (
                        <p className="text-[11.5px] text-muted">No entries.</p>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div className="mt-6">
                  <EmptyState
                    icon={<CalendarEmpty />}
                    title="A quiet day"
                    description="No work session was recorded on this date."
                  />
                </div>
              )}
            </>
          ) : (
            <Spinner />
          )}
        </Card>
      </div>

      <ActivityDialog activity={editing} onClose={() => setEditing(null)} />
    </div>
  )
}

function CalendarEmpty() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M8 3v4M16 3v4M3 10h18" />
    </svg>
  )
}
