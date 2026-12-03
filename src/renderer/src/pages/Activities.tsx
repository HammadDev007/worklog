import { useEffect, useMemo, useState } from 'react'
import { DateTime } from 'luxon'
import { PencilLine, Search, SlidersHorizontal } from 'lucide-react'
import type { ActivityDTO, SearchResult, TimeFormat } from '@shared/types'
import { formatDateISO, formatDuration, formatRange } from '@shared/domain/time'
import { useAppStore, toast } from '../store'
import { errorMessage, unwrap } from '../lib/api'
import { Badge, Button, Card, Input, Spinner, cn } from '../components/ui'
import { ActivityDialog } from '../components/dialogs'

function statusBadge(activity: ActivityDTO) {
  switch (activity.status) {
    case 'auto_timeout':
      return <Badge tone="neutral">Auto-saved</Badge>
    case 'missed':
      return <Badge tone="warning">Missed</Badge>
    case 'unaccounted':
      return <Badge tone="neutral">Unaccounted</Badge>
    case 'pending':
      return <Badge tone="accent">Pending</Badge>
    default:
      return activity.isEdited ? <Badge tone="accent">Edited</Badge> : <Badge tone="success">Saved</Badge>
  }
}

export function Activities(): React.ReactElement {
  const snapshot = useAppStore((state) => state.snapshot)
  const fmt: TimeFormat = snapshot?.settings.timeFormat ?? '12h'
  const today = formatDateISO(Date.now())
  const [text, setText] = useState('')
  const [from, setFrom] = useState(() => formatDateISO(Date.now() - 30 * 86400000))
  const [to, setTo] = useState(today)
  const [results, setResults] = useState<SearchResult[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<ActivityDTO | null>(null)

  useEffect(() => {
    let active = true
    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        const rows = await unwrap(
          window.worklog.searchActivities({ text: text.trim() || undefined, from, to, limit: 500 })
        )
        if (active) setResults(rows)
      } catch (error) {
        if (active) toast.error(errorMessage(error))
      } finally {
        if (active) setLoading(false)
      }
    }, 220)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [text, from, to])

  const groups = useMemo(() => {
    const map = new Map<string, SearchResult[]>()
    for (const row of results) {
      const list = map.get(row.sessionDate) ?? []
      list.push(row)
      map.set(row.sessionDate, list)
    }
    return [...map.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))
  }, [results])

  const totalMinutes = results.reduce(
    (sum, row) => sum + Math.max(0, Math.round((row.activity.periodEndAt - row.activity.periodStartAt) / 60000)),
    0
  )

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.03em]">Activity logs</h1>
          <p className="mt-1 text-[12.5px] text-muted">
            Every recorded interval, searchable and editable. {results.length} entries · {formatDuration(totalMinutes * 60000)}
          </p>
        </div>
      </header>

      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
            <Input
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Search descriptions…"
              className="pl-9"
            />
          </div>
          <div className="flex items-center gap-2 text-[11.5px] text-muted">
            <SlidersHorizontal size={14} className="text-faint" />
            <Input
              type="date"
              value={from}
              max={to}
              onChange={(event) => setFrom(event.target.value)}
              className="h-9 w-[140px] tabular-nums"
            />
            <span className="text-faint">to</span>
            <Input
              type="date"
              value={to}
              min={from}
              onChange={(event) => setTo(event.target.value)}
              className="h-9 w-[140px] tabular-nums"
            />
          </div>
        </div>
      </Card>

      {loading ? <Spinner label="Searching your journal…" /> : null}

      {!loading && !results.length ? (
        <Card className="px-6 py-12 text-center">
          <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-2xl bg-surface-3 text-faint">
            <Search size={19} />
          </div>
          <h2 className="text-[13.5px] font-semibold">No entries found</h2>
          <p className="mx-auto mt-1 max-w-sm text-[12px] leading-relaxed text-muted">
            Try a wider date range, or clear the search. Only text you entered is searchable; timestamps are never indexed.
          </p>
        </Card>
      ) : null}

      <div className="space-y-4">
        {groups.map(([date, rows]) => {
          const dayNet = rows.reduce(
            (sum, row) => sum + Math.max(0, Math.round((row.activity.periodEndAt - row.activity.periodStartAt) / 60000)),
            0
          )
          return (
            <Card key={date} className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-border bg-surface-2/60 px-5 py-2.5">
                <div className="text-[12px] font-semibold tracking-[-0.01em]">
                  {DateTime.fromISO(date).toFormat('cccc, d LLLL yyyy')}
                </div>
                <div className="text-[11px] tabular-nums text-muted">
                  {rows.length} entries · {formatDuration(dayNet * 60000)}
                </div>
              </div>
              <div className="divide-y divide-border">
                {rows.map(({ activity }) => (
                  <div key={activity.id} className="group flex items-center gap-4 px-5 py-2.5 hover:bg-surface-2/60">
                    <div className="w-[150px] shrink-0 text-[11.5px] tabular-nums text-muted">
                      {formatRange(activity.periodStartAt, activity.periodEndAt, fmt)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div
                        className={cn(
                          'truncate text-[12.5px]',
                          activity.description ? 'text-text' : 'italic text-faint'
                        )}
                      >
                        {activity.description || 'No activity reported'}
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-faint">
                        {formatDuration(activity.periodEndAt - activity.periodStartAt)}
                        {activity.isAutoGenerated ? ' · automatic' : ''}
                        {activity.isEdited ? ' · edited' : ''}
                      </div>
                    </div>
                    <div className="shrink-0">{statusBadge(activity)}</div>
                    <button
                      type="button"
                      onClick={() => setEditing(activity)}
                      className="focus-ring h-7 w-7 shrink-0 rounded-lg text-faint opacity-0 transition-opacity hover:bg-surface-3 hover:text-text group-hover:opacity-100"
                      aria-label="Edit activity"
                    >
                      <PencilLine size={14} className="mx-auto" />
                    </button>
                  </div>
                ))}
              </div>
            </Card>
          )
        })}
      </div>

      <ActivityDialog activity={editing} onClose={() => setEditing(null)} />
    </div>
  )
}
