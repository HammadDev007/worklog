import { Coffee, PencilLine, Timer, WifiOff } from 'lucide-react'
import type { ActivityDTO, BreakDTO, SessionSummary, TimeFormat } from '@shared/types'
import { formatDuration, formatRange, formatTime } from '@shared/domain/time'
import { Badge } from './ui'

interface TimelineItem {
  key: string
  start: number
  end: number
  title: string
  detail: string
  tone: 'success' | 'neutral' | 'warning' | 'accent'
  label: string
  activity?: ActivityDTO
  live?: boolean
  icon?: React.ReactNode
}

export function buildTimeline(
  activities: ActivityDTO[],
  breaks: BreakDTO[],
  session: SessionSummary | null,
  now: number
): TimelineItem[] {
  const items: TimelineItem[] = []

  for (const activity of activities) {
    const isPending = activity.status === 'pending'
    const isAuto = activity.status === 'auto_timeout'
    const isMissed = activity.status === 'missed'
    const isUnaccounted = activity.status === 'unaccounted'

    items.push({
      key: `a-${activity.id}`,
      start: activity.periodStartAt,
      end: activity.periodEndAt,
      title: activity.description || (isPending ? 'Waiting for your note' : 'No activity reported'),
      detail: isMissed
        ? 'Reminder not delivered · computer unavailable'
        : isUnaccounted
          ? 'Untracked interval · add a note if you were working'
          : isAuto
            ? 'Saved automatically after 10 minutes'
            : activity.isEdited
              ? 'Edited later'
              : '',
      tone: isPending ? 'accent' : isMissed ? 'warning' : isUnaccounted ? 'neutral' : 'success',
      label: isPending ? 'Pending' : isMissed ? 'Missed' : isUnaccounted ? 'Unaccounted' : isAuto ? 'Auto' : 'Saved',
      activity
    })
  }

  for (const record of breaks) {
    items.push({
      key: `b-${record.id}`,
      start: record.startedAt,
      end: record.endedAt ?? now,
      title: record.kind === 'break' ? 'Break' : 'Computer unavailable',
      detail: record.description ?? '',
      tone: record.kind === 'break' ? 'warning' : 'neutral',
      label: record.kind === 'break' ? 'Break' : 'Away',
      live: record.endedAt === null,
      icon: record.kind === 'break' ? <Coffee size={13} /> : <WifiOff size={13} />
    })
  }

  return items.sort((a, b) => a.start - b.start || a.end - b.end)
}

export function Timeline({
  activities,
  breaks,
  session,
  now,
  format,
  onEdit
}: {
  activities: ActivityDTO[]
  breaks: BreakDTO[]
  session: SessionSummary | null
  now: number
  format: TimeFormat
  onEdit: (activity: ActivityDTO) => void
}): React.ReactElement {
  const items = buildTimeline(activities, breaks, session, now)

  if (!session) {
    return (
      <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
        <div className="mb-3 grid h-11 w-11 place-items-center rounded-2xl bg-accent-soft text-accent-text">
          <Timer size={19} />
        </div>
        <h3 className="text-[13.5px] font-semibold">Your day starts with a check-in</h3>
        <p className="mt-1 max-w-xs text-[12px] leading-relaxed text-muted">
          Once you check in, every reminder interval appears here as a timestamped activity.
        </p>
      </div>
    )
  }

  if (!items.length) {
    return (
      <div className="px-5 py-10 text-center">
        <p className="text-[12.5px] text-muted">
          Nothing logged yet. The first reminder arrives{' '}
          {session.nextReminderAt ? `at ${formatTime(session.nextReminderAt, format)}` : 'soon'}.
        </p>
      </div>
    )
  }

  return (
    <div className="px-3 pb-3">
      {items.map((item, index) => (
        <div key={item.key} className="group relative flex gap-3 rounded-xl px-2 py-2.5 hover:bg-surface-2">
          <div className="w-[104px] shrink-0 pt-0.5 text-[11px] tabular-nums text-muted">
            {formatRange(item.start, item.end, format)}
            <div className="mt-0.5 text-[10.5px] text-faint">{formatDuration(item.end - item.start)}</div>
          </div>
          <div className="relative flex w-4 shrink-0 justify-center pt-1.5">
            <span
              className={
                item.live
                  ? 'absolute top-2 h-2 w-2 rounded-full bg-warning animate-soft-pulse'
                  : item.tone === 'accent'
                    ? 'absolute top-2 h-2 w-2 rounded-full bg-accent ring-4 ring-accent/15'
                    : item.tone === 'warning'
                      ? 'absolute top-2 h-2 w-2 rounded-full bg-warning'
                      : item.tone === 'success'
                        ? 'absolute top-2 h-2 w-2 rounded-full bg-success'
                        : 'absolute top-2 h-2 w-2 rounded-full bg-border-strong'
              }
            />
            {index < items.length - 1 ? (
              <span className="mt-4 h-full w-px bg-border" aria-hidden />
            ) : null}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-[12.5px] font-medium text-text">{item.title}</span>
              <Badge
                tone={
                  item.label === 'Saved'
                    ? 'success'
                    : item.label === 'Pending'
                      ? 'accent'
                      : item.label === 'Missed' || item.label === 'Break'
                        ? 'warning'
                        : 'neutral'
                }
              >
                {item.icon}
                {item.label}
              </Badge>
            </div>
            {item.detail ? <div className="mt-0.5 truncate text-[11px] text-muted">{item.detail}</div> : null}
          </div>
          {item.activity ? (
            <button
              type="button"
              onClick={() => onEdit(item.activity as ActivityDTO)}
              className="focus-ring mt-0.5 h-7 w-7 shrink-0 rounded-lg text-faint opacity-0 transition-opacity hover:bg-surface-3 hover:text-text group-hover:opacity-100"
              aria-label="Edit activity"
            >
              <PencilLine size={14} className="mx-auto" />
            </button>
          ) : null}
        </div>
      ))}
    </div>
  )
}
