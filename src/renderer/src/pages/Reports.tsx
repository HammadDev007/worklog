import { useEffect, useMemo, useState } from 'react'
import { DateTime } from 'luxon'
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, FileText, TrendingUp } from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts'
import type { DayReport, MonthReport, WeekReport } from '@shared/types'
import { formatDuration, formatMinutes, formatTime, formatWeekday } from '@shared/domain/time'
import { useAppStore, toast } from '../store'
import { errorMessage, unwrap } from '../lib/api'
import { Badge, Button, Card, Input, Segmented, Spinner, cn } from '../components/ui'

type Tab = 'daily' | 'weekly' | 'monthly'

const chartTooltip = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 12,
  fontSize: 12,
  color: 'var(--text)',
  boxShadow: '0 8px 24px rgba(15,23,42,0.12)'
}

function Metric({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'success' | 'warning' }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <div className="text-[11px] font-medium text-muted">{label}</div>
      <div
        className={cn(
          'mt-1.5 text-[19px] font-semibold tracking-[-0.02em] tabular-nums',
          tone === 'success' ? 'text-success' : tone === 'warning' ? 'text-warning' : 'text-text'
        )}
      >
        {value}
      </div>
      {sub ? <div className="mt-0.5 text-[10.5px] text-faint">{sub}</div> : null}
    </div>
  )
}

function DayRow({ day, format }: { day: DayReport; format: '12h' | '24h' }) {
  return (
    <div className="grid grid-cols-[86px_1fr_90px_90px_90px] items-center gap-3 border-b border-border px-4 py-2 text-[12px] last:border-0">
      <div className="text-muted">{DateTime.fromISO(day.date).toFormat('EEE d LLL')}</div>
      <div className="text-[11.5px] text-muted">
        {day.checkInAt ? formatTime(day.checkInAt, format) : '—'}
        {day.checkOutAt ? ` – ${formatTime(day.checkOutAt, format)}` : day.status === 'active' ? ' – now' : ''}
      </div>
      <div className="text-right tabular-nums">{day.netMinutes ? formatMinutes(day.netMinutes) : '—'}</div>
      <div className="text-right tabular-nums text-muted">{day.breakMinutes ? formatMinutes(day.breakMinutes) : '—'}</div>
      <div className="flex justify-end">
        {day.sessionId ? (
          day.targetReached ? (
            <Badge tone="success">Met</Badge>
          ) : (
            <Badge tone="neutral">Open</Badge>
          )
        ) : (
          <span className="text-[10.5px] text-faint">—</span>
        )}
      </div>
    </div>
  )
}

export function Reports(): React.ReactElement {
  const snapshot = useAppStore((state) => state.snapshot)
  const fmt = snapshot?.settings.timeFormat ?? '12h'
  const today = DateTime.now().toISODate() ?? ''
  const [tab, setTab] = useState<Tab>('daily')
  const [date, setDate] = useState(today)
  const [month, setMonth] = useState(DateTime.now().toFormat('yyyy-MM'))
  const [daily, setDaily] = useState<DayReport | null>(null)
  const [week, setWeek] = useState<WeekReport | null>(null)
  const [monthly, setMonthly] = useState<MonthReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState<'excel' | 'word' | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    const load = async (): Promise<void> => {
      try {
        if (tab === 'daily') {
          const report = await unwrap(window.worklog.daily(date))
          if (active) setDaily(report)
        } else if (tab === 'weekly') {
          const report = await unwrap(window.worklog.week(date))
          if (active) setWeek(report)
        } else {
          const report = await unwrap(window.worklog.month(month))
          if (active) setMonthly(report)
        }
      } catch (error) {
        if (active) toast.error(errorMessage(error))
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [tab, date, month])

  const range = useMemo(() => {
    if (tab === 'daily') return { from: date, to: date, label: 'Daily report' }
    if (tab === 'weekly' && week) return { from: week.from, to: week.to, label: 'Weekly report' }
    if (tab === 'monthly' && monthly) return { from: monthly.from, to: monthly.to, label: 'Monthly report' }
    return null
  }, [tab, date, week, monthly])

  const runExport = async (kind: 'excel' | 'word'): Promise<void> => {
    if (!range) return
    setExporting(kind)
    try {
      const result =
        kind === 'excel'
          ? await unwrap(window.worklog.exportExcel(range))
          : await unwrap(window.worklog.exportWord(range))
      if (result) toast.success(`Report saved to ${result.path}`)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setExporting(null)
    }
  }

  const shift = (days: number): void => {
    setDate(DateTime.fromISO(date).plus({ days }).toISODate() ?? date)
  }

  const weekData = week?.days.map((day) => ({
    label: formatWeekday(day.date),
    date: day.date,
    net: Math.round((day.netMinutes / 60) * 100) / 100,
    breaks: Math.round((day.breakMinutes / 60) * 100) / 100,
    expected: Math.round((day.expectedMinutes / 60) * 100) / 100
  }))

  const monthData = monthly?.days.map((day) => ({
    label: String(Number(day.date.slice(-2))),
    date: day.date,
    net: Math.round((day.netMinutes / 60) * 100) / 100
  }))

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.03em]">Reports</h1>
          <p className="mt-1 text-[12.5px] text-muted">Planned versus actual time, calculated from recorded intervals.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => void runExport('excel')} loading={exporting === 'excel'}>
            <FileSpreadsheet size={15} /> Excel
          </Button>
          <Button variant="secondary" onClick={() => void runExport('word')} loading={exporting === 'word'}>
            <FileText size={15} /> Word
          </Button>
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={tab}
          onChange={(next) => setTab(next)}
          options={[
            { value: 'daily', label: 'Daily' },
            { value: 'weekly', label: 'Weekly' },
            { value: 'monthly', label: 'Monthly' }
          ]}
        />
        <div className="flex items-center gap-2">
          {tab === 'daily' ? (
            <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="w-[154px]" />
          ) : null}
          {tab === 'weekly' ? (
            <>
              <Button variant="ghost" size="sm" onClick={() => shift(-7)} aria-label="Previous week">
                <ChevronLeft size={15} />
              </Button>
              <div className="min-w-[190px] text-center text-[12px] font-medium tabular-nums">
                {week ? `${DateTime.fromISO(week.from).toFormat('d LLL')} – ${DateTime.fromISO(week.to).toFormat('d LLL yyyy')}` : '—'}
              </div>
              <Button variant="ghost" size="sm" onClick={() => shift(7)} aria-label="Next week">
                <ChevronRight size={15} />
              </Button>
            </>
          ) : null}
          {tab === 'monthly' ? (
            <Input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="w-[154px]" />
          ) : null}
        </div>
      </div>

      {loading ? <Spinner label="Building report…" /> : null}

      {!loading && tab === 'daily' && daily ? (
        <div className="space-y-4">
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold tracking-[-0.01em]">
                  {DateTime.fromISO(daily.date).toFormat('cccc, d LLLL yyyy')}
                </h2>
                <p className="mt-0.5 text-[11.5px] text-muted">
                  {daily.sessionId
                    ? `${daily.checkInAt ? formatTime(daily.checkInAt, fmt) : '—'} – ${
                        daily.checkOutAt ? formatTime(daily.checkOutAt, fmt) : 'in progress'
                      } · ${daily.activityCount} activities`
                    : 'No session recorded on this day.'}
                </p>
              </div>
              {daily.sessionId ? (
                <Badge tone={daily.targetReached ? 'success' : daily.status === 'active' ? 'accent' : 'neutral'}>
                  {daily.targetReached ? 'Target met' : daily.status === 'active' ? 'In progress' : 'Target missed'}
                </Badge>
              ) : null}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2.5 md:grid-cols-4">
              <Metric label="Net worked" value={formatMinutes(daily.netMinutes)} sub="Excludes breaks" />
              <Metric label="Session" value={formatMinutes(daily.sessionMinutes)} sub="Check-in to checkout" />
              <Metric label="Breaks" value={formatMinutes(daily.breakMinutes)} sub="Recorded separately" />
              <Metric
                label="Unaccounted"
                value={formatMinutes(daily.unavailableMinutes)}
                sub="Machine unavailable"
                tone={daily.unavailableMinutes ? 'warning' : undefined}
              />
              <Metric label="Expected" value={formatMinutes(daily.expectedMinutes)} sub="Daily target" />
              <Metric label="Activities" value={String(daily.activityCount)} sub={`${daily.missingCount} missing`} />
              <Metric
                label="First check-in"
                value={daily.checkInAt ? formatTime(daily.checkInAt, fmt) : '—'}
                sub="Local time"
              />
              <Metric
                label="Final checkout"
                value={daily.checkOutAt ? formatTime(daily.checkOutAt, fmt) : daily.status === 'active' ? 'Active' : '—'}
                sub={daily.checkOutAt ? 'Session closed' : ''}
              />
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="border-b border-border px-5 py-3">
              <h2 className="text-[13px] font-semibold">Activity timeline</h2>
            </div>
            {daily.activities.length ? (
              <div className="divide-y divide-border">
                {daily.activities.map((activity) => (
                  <div key={activity.id} className="flex items-start gap-4 px-5 py-2.5">
                    <div className="w-[150px] shrink-0 text-[11.5px] tabular-nums text-muted">
                      {formatTime(activity.periodStartAt, fmt)} – {formatTime(activity.periodEndAt, fmt)}
                    </div>
                    <div className="min-w-0 flex-1 text-[12.5px]">
                      {activity.description || <span className="italic text-faint">No activity reported</span>}
                    </div>
                    <Badge
                      tone={
                        activity.status === 'auto_timeout'
                          ? 'neutral'
                          : activity.status === 'missed'
                            ? 'warning'
                            : activity.status === 'pending'
                              ? 'accent'
                              : 'success'
                      }
                    >
                      {activity.status === 'auto_timeout'
                        ? 'Auto'
                        : activity.status === 'missed'
                          ? 'Missed'
                          : activity.status === 'unaccounted'
                            ? 'Unaccounted'
                            : activity.isEdited
                              ? 'Edited'
                              : 'Saved'}
                    </Badge>
                  </div>
                ))}
              </div>
            ) : (
              <p className="px-5 py-8 text-center text-[12px] text-muted">No activities recorded for this day.</p>
            )}
          </Card>

          {daily.breaks.length ? (
            <Card className="overflow-hidden">
              <div className="border-b border-border px-5 py-3">
                <h2 className="text-[13px] font-semibold">Breaks and unavailable time</h2>
              </div>
              <div className="divide-y divide-border">
                {daily.breaks.map((record) => (
                  <div key={record.id} className="flex items-center justify-between px-5 py-2.5 text-[12px]">
                    <span className="text-muted">
                      {record.kind === 'break' ? 'Break' : 'Computer unavailable'} ·{' '}
                      {formatTime(record.startedAt, fmt)} –{' '}
                      {record.endedAt ? formatTime(record.endedAt, fmt) : 'now'}
                    </span>
                    <span className="tabular-nums">{formatDuration(record.durationMs)}</span>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}

      {!loading && tab === 'weekly' && week ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
            <Metric label="Total net" value={formatMinutes(week.totalNetMinutes)} sub={`${week.sessions} working days`} />
            <Metric label="Total breaks" value={formatMinutes(week.totalBreakMinutes)} sub="User-recorded" />
            <Metric label="Daily average" value={formatMinutes(week.averageNetMinutes)} sub="Per working day" />
            <Metric
              label="Planned vs actual"
              value={`${Math.round((week.totalNetMinutes / Math.max(1, week.totalExpectedMinutes)) * 100)}%`}
              sub={`${formatMinutes(week.totalNetMinutes)} of ${formatMinutes(week.totalExpectedMinutes)}`}
            />
          </div>

          <Card className="p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-[13px] font-semibold">Hours per day</h2>
              <span className="text-[11px] text-muted">{week.activityCount} activities · {week.averageActivitiesPerDay}/day</span>
            </div>
            <div className="h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={weekData} barGap={4} margin={{ top: 4, right: 4, bottom: 0, left: -18 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted)' }} />
                  <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--faint)' }} />
                  <Tooltip
                    contentStyle={chartTooltip}
                    cursor={{ fill: 'color-mix(in srgb, var(--accent) 7%, transparent)' }}
                    formatter={(value: unknown, name: unknown) => [
                      `${Number(value ?? 0)} h`,
                      name === 'net' ? 'Net' : 'Expected'
                    ]}
                  />
                  <Bar dataKey="expected" fill="var(--border-strong)" radius={[4, 4, 0, 0]} barSize={16} />
                  <Bar dataKey="net" fill="var(--accent)" radius={[4, 4, 0, 0]} barSize={16} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-2 flex items-center gap-4 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-accent" /> Net worked
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-border-strong" /> Expected
              </span>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="grid grid-cols-[86px_1fr_90px_90px_90px] gap-3 border-b border-border bg-surface-2/60 px-4 py-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
              <div>Day</div>
              <div>Session</div>
              <div className="text-right">Net</div>
              <div className="text-right">Break</div>
              <div className="text-right">Target</div>
            </div>
            {week.days.map((day) => (
              <DayRow key={day.date} day={day} format={fmt} />
            ))}
          </Card>
        </div>
      ) : null}

      {!loading && tab === 'monthly' && monthly ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
            <Metric label="Total net" value={formatMinutes(monthly.totalNetMinutes)} sub={`${monthly.workingDays} working days`} />
            <Metric label="Daily average" value={formatMinutes(monthly.averageNetMinutes)} sub="Per working day" />
            <Metric
              label="Longest day"
              value={monthly.longestDay ? formatMinutes(monthly.longestDay.netMinutes) : '—'}
              sub={monthly.longestDay ? DateTime.fromISO(monthly.longestDay.date).toFormat('d LLL') : ''}
            />
            <Metric
              label="Shortest day"
              value={monthly.shortestDay ? formatMinutes(monthly.shortestDay.netMinutes) : '—'}
              sub={monthly.shortestDay ? DateTime.fromISO(monthly.shortestDay.date).toFormat('d LLL') : ''}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <Card className="p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-[13px] font-semibold">Daily net hours</h2>
                <span className="text-[11px] text-muted">{monthly.activityCount} activities</span>
              </div>
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthData} margin={{ top: 4, right: 4, bottom: 0, left: -22 }}>
                    <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: 'var(--faint)' }} interval={2} />
                    <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--faint)' }} />
                    <Tooltip
                      contentStyle={chartTooltip}
                      cursor={{ fill: 'color-mix(in srgb, var(--accent) 7%, transparent)' }}
                      formatter={(value: unknown) => [`${Number(value ?? 0)} h`, 'Net']}
                      labelFormatter={(label) => `${label} ${DateTime.fromISO(monthly.month + '-01').toFormat('LLL')}`}
                    />
                    <Bar dataKey="net" radius={[3, 3, 0, 0]}>
                      {monthData?.map((entry) => (
                        <Cell
                          key={entry.date}
                          fill={entry.net >= 6 ? 'var(--accent)' : entry.net > 0 ? 'color-mix(in srgb, var(--accent) 55%, transparent)' : 'var(--border)'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-5">
              <div className="mb-4 flex items-center gap-2">
                <TrendingUp size={15} className="text-accent" />
                <h2 className="text-[13px] font-semibold">When you log activity</h2>
              </div>
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthly.hourBuckets} margin={{ top: 4, right: 4, bottom: 0, left: -28 }}>
                    <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
                    <XAxis dataKey="hour" tickLine={false} axisLine={false} tick={{ fontSize: 9, fill: 'var(--faint)' }} interval={3} />
                    <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: 'var(--faint)' }} />
                    <Tooltip
                      contentStyle={chartTooltip}
                      cursor={{ fill: 'color-mix(in srgb, var(--accent) 7%, transparent)' }}
                      formatter={(value: unknown) => [`${Number(value ?? 0)} entries`, 'Logged']}
                      labelFormatter={(hour) => `${hour}:00`}
                    />
                    <Bar dataKey="count" fill="var(--accent)" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                Counts activities by local start time. No productivity score is inferred from hours alone.
              </p>
            </Card>
          </div>

          <Card className="overflow-hidden">
            <div className="grid grid-cols-[86px_1fr_90px_90px_90px] gap-3 border-b border-border bg-surface-2/60 px-4 py-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
              <div>Day</div>
              <div>Session</div>
              <div className="text-right">Net</div>
              <div className="text-right">Break</div>
              <div className="text-right">Target</div>
            </div>
            {monthly.days
              .filter((day) => day.sessionId)
              .map((day) => (
                <DayRow key={day.date} day={day} format={fmt} />
              ))}
          </Card>
        </div>
      ) : null}

      {!loading && tab === 'daily' && daily && !daily.sessionId ? (
        <Card className="px-6 py-10 text-center">
          <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-2xl bg-surface-3 text-faint">
            <Download size={18} />
          </div>
          <h2 className="text-[13.5px] font-semibold">Nothing recorded</h2>
          <p className="mt-1 text-[12px] text-muted">Choose another date, or check in to begin today’s journal.</p>
        </Card>
      ) : null}
    </div>
  )
}
