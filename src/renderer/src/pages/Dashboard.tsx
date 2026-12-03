import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  CalendarCheck,
  CheckCircle2,
  Clock3,
  Coffee,
  Pause,
  Play,
  Square,
  Target,
  Timer,
  TriangleAlert,
  Zap
} from 'lucide-react'
import type { ActivityDTO, SessionSummary } from '@shared/types'
import { netMs, sumBreaks } from '@shared/domain/schedule'
import {
  formatDateLong,
  formatDuration,
  formatTime
} from '@shared/domain/time'
import { useAppStore, toast } from '../store'
import { errorMessage, unwrap } from '../lib/api'
import { Badge, Button, Card, Progress, Select, cn } from '../components/ui'
import { Timeline } from '../components/Timeline'
import { ActivityDialog, CheckInDialog, CheckoutDialog, PendingDialog, ReviewDialog } from '../components/dialogs'

function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return now
}

function greeting(hour: number): string {
  if (hour < 5) return 'Working late'
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

function Stat({
  label,
  value,
  sub,
  icon,
  accent
}: {
  label: string
  value: string
  sub: string
  icon: React.ReactNode
  accent?: boolean
}) {
  return (
    <Card className="px-4 py-3.5">
      <div className="flex items-center justify-between">
        <span className="text-[11.5px] font-medium text-muted">{label}</span>
        <span className={accent ? 'text-accent' : 'text-faint'}>{icon}</span>
      </div>
      <div className="mt-2 text-[21px] font-semibold tracking-[-0.03em] tabular-nums">{value}</div>
      <div className="mt-0.5 truncate text-[11px] text-faint">{sub}</div>
    </Card>
  )
}

function sessionStatus(session: SessionSummary | null, net: number): { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' | 'accent' } {
  if (!session) return { label: 'Not checked in', tone: 'neutral' }
  if (session.status === 'completed') return { label: 'Checked out', tone: 'neutral' }
  if (session.pauseReason === 'stale') return { label: 'Needs review', tone: 'danger' }
  if (session.pauseReason === 'reconciling') return { label: 'Unaccounted', tone: 'warning' }
  if (session.onBreak) return { label: 'On break', tone: 'warning' }
  if (session.targetReachedAt !== null || net >= session.expectedDurationMinutes * 60000) {
    return { label: 'Target complete', tone: 'success' }
  }
  return { label: 'Working', tone: 'success' }
}

export function Dashboard(): React.ReactElement {
  const snapshot = useAppStore((state) => state.snapshot)
  const setSnapshot = useAppStore((state) => state.setSnapshot)
  const now = useNow()
  const [checkInOpen, setCheckInOpen] = useState(false)
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [pendingOpen, setPendingOpen] = useState(false)
  const [editing, setEditing] = useState<ActivityDTO | null>(null)
  const [busy, setBusy] = useState(false)
  const promptedPending = useRef(false)

  const session = snapshot?.session ?? null
  const breaks = snapshot?.breaks ?? []
  const activities = snapshot?.activities ?? []
  const pending = snapshot?.pending ?? []
  const settings = snapshot?.settings
  const fmt = settings?.timeFormat ?? '12h'

  useEffect(() => {
    if (snapshot?.review) setReviewOpen(true)
  }, [snapshot?.review?.reason, snapshot?.review?.count])

  useEffect(() => {
    if (!promptedPending.current && pending.length > 0 && !snapshot?.ringing) {
      promptedPending.current = true
      setPendingOpen(true)
    }
  }, [pending.length, snapshot?.ringing])

  const live = useMemo(() => {
    if (!session) return { elapsed: 0, breakMs: 0, gapMs: 0, net: 0 }
    const elapsed = Math.max(0, (session.checkOutAt ?? now) - session.checkInAt)
    const breakMs = sumBreaks(breaks, now, 'break')
    const gapMs = sumBreaks(breaks, now, 'system_gap')
    return { elapsed, breakMs, gapMs, net: Math.max(0, netMs(session.checkInAt, now, breaks, session.checkOutAt)) }
  }, [session, breaks, now])

  const status = sessionStatus(session, live.net)
  const active = session?.status === 'active'
  const targetMs = (session?.expectedDurationMinutes ?? 0) * 60000
  const progress = targetMs > 0 ? (live.net / targetMs) * 100 : 0
  const remainingMs = Math.max(0, targetMs - live.net)
  const nextIn = session?.nextReminderAt ? session.nextReminderAt - now : null

  const actions = async (run: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await run()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const startBreak = (): Promise<void> =>
    actions(async () => {
      const next = await unwrap(window.worklog.startBreak())
      setSnapshot(next)
      toast.info('Break started. Reminders are paused.')
    })

  const resume = (): Promise<void> =>
    actions(async () => {
      const next = await unwrap(window.worklog.resume())
      setSnapshot(next)
      toast.success('Back to work. Reminders restart from now.')
    })

  const changeInterval = (minutes: number): Promise<void> =>
    actions(async () => {
      const next = await unwrap(window.worklog.updateInterval(minutes))
      setSnapshot(next)
      toast.info(`Reminders every ${minutes} minutes from the current schedule.`)
    })

  if (!snapshot || !settings) return <div />

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.035em]">{greeting(new Date(now).getHours())}</h1>
          <p className="mt-1 flex items-center gap-2 text-[12.5px] text-muted">
            <CalendarCheck size={14} className="text-faint" />
            {formatDateLong(now)}
            <span className="text-faint">·</span>
            <span>{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!active ? (
            <Button variant="primary" size="lg" onClick={() => setCheckInOpen(true)}>
              <Play size={16} /> Check in
            </Button>
          ) : (
            <>
              {session?.onBreak ? (
                <Button variant="secondary" size="lg" onClick={() => void resume()} disabled={busy}>
                  <Play size={15} /> Resume work
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="lg"
                  onClick={() => void startBreak()}
                  disabled={busy || session?.pauseReason === 'stale' || session?.pauseReason === 'reconciling'}
                >
                  <Coffee size={15} /> Start break
                </Button>
              )}
              <Button variant="danger" size="lg" onClick={() => setCheckoutOpen(true)} disabled={busy}>
                <Square size={14} /> Check out
              </Button>
            </>
          )}
        </div>
      </header>

      {snapshot.review ? (
        <Card
          className={cn(
            'flex flex-wrap items-center justify-between gap-3 border-warning/30 bg-warning-soft px-4 py-3',
            snapshot.review.reason === 'stale' && 'border-danger/25 bg-danger-soft'
          )}
        >
          <div className="flex items-start gap-2.5">
            <TriangleAlert
              size={16}
              className={cn('mt-0.5 shrink-0', snapshot.review.reason === 'stale' ? 'text-danger' : 'text-warning')}
            />
            <div>
              <div className="text-[12.5px] font-semibold text-text">
                {snapshot.review.reason === 'stale'
                  ? 'Activity reminders are paused'
                  : `${snapshot.review.count} missed interval${snapshot.review.count === 1 ? '' : 's'} need attention`}
              </div>
              <div className="text-[11.5px] text-muted">
                {snapshot.review.reason === 'stale'
                  ? 'Three entries went unanswered. Nothing is lost — resume or check out.'
                  : 'WorkLog will not invent records for time the computer was unavailable.'}
              </div>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setReviewOpen(true)}>
            Review now
          </Button>
        </Card>
      ) : null}

      {pending.length > 0 && !snapshot.review ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-accent/25 bg-accent-soft px-4 py-3">
          <div className="flex items-start gap-2.5">
            <Timer size={16} className="mt-0.5 shrink-0 text-accent" />
            <div>
              <div className="text-[12.5px] font-semibold text-text">
                {pending.length} activity {pending.length === 1 ? 'entry is' : 'entries are'} waiting for a note
              </div>
              <div className="text-[11.5px] text-muted">
                The interval is already saved. Fill it in before it auto-saves as “No activity reported”.
              </div>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setPendingOpen(true)}>
            Log now
          </Button>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat
          label="Check-in"
          value={session ? formatTime(session.checkInAt, fmt) : '—'}
          sub={session ? 'Session started' : 'Not checked in yet'}
          icon={<Clock3 size={15} />}
        />
        <Stat
          label="Expected hours"
          value={session ? formatDuration(targetMs) : formatDuration(settings.defaultWorkingDurationMinutes * 60000)}
          sub={session ? 'Net of breaks' : 'Default target'}
          icon={<Target size={15} />}
        />
        <Stat
          label="Time worked"
          value={session ? formatDuration(live.net) : '0m'}
          sub={
            session
              ? session.status === 'completed'
                ? 'Final net time'
                : remainingMs > 0
                  ? `${formatDuration(remainingMs)} to target`
                  : 'Target reached'
              : 'Starts at check-in'
          }
          icon={<Timer size={15} />}
          accent={active && remainingMs === 0}
        />
        <Stat
          label="Break"
          value={session ? formatDuration(live.breakMs) : '0m'}
          sub={live.gapMs > 0 ? `${formatDuration(live.gapMs)} unaccounted` : 'Recorded separately'}
          icon={<Coffee size={15} />}
        />
        <Stat
          label="Next reminder"
          value={
            !session
              ? '—'
              : session.status === 'completed'
                ? '—'
                : session.pauseReason === 'break'
                  ? 'Paused'
                  : session.nextReminderAt
                    ? formatTime(session.nextReminderAt, fmt)
                    : 'Paused'
          }
          sub={
            !session
              ? 'After check-in'
              : active && nextIn !== null
                ? nextIn <= 0
                  ? 'Due now'
                  : `in ${formatDuration(Math.max(0, nextIn))}`
                : session.onBreak
                  ? 'Resumes with work'
                  : 'No active schedule'
          }
          icon={<Bell size={15} />}
        />
        <Stat
          label="Status"
          value={status.label}
          sub={session ? `Every ${session.reminderIntervalMinutes} min · local time` : 'Offline and private'}
          icon={<Zap size={15} />}
          accent={status.tone === 'success' || status.tone === 'accent'}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card className="min-h-[380px] overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
            <div>
              <h2 className="text-[13.5px] font-semibold tracking-[-0.01em]">Today’s timeline</h2>
              <p className="text-[11px] text-muted">
                {session ? `${activities.length} entries · ${breaks.length} breaks` : 'Nothing tracked yet'}
              </p>
            </div>
            {session?.status === 'active' ? (
              <Badge tone={status.tone === 'danger' ? 'danger' : status.tone === 'warning' ? 'warning' : 'success'}>
                {status.label}
              </Badge>
            ) : null}
          </div>
          <Timeline
            activities={activities}
            breaks={breaks}
            session={session}
            now={now}
            format={fmt}
            onEdit={(activity) => setEditing(activity)}
          />
          {pending.length ? (
            <div className="border-t border-border px-5 py-3 text-[11.5px] text-warning">
              {pending.length} activity {pending.length === 1 ? 'entry is' : 'entries are'} waiting for a note.
            </div>
          ) : null}
        </Card>

        <div className="space-y-4">
          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[13px] font-semibold tracking-[-0.01em]">Session</h2>
              {session?.status === 'active' ? (
                <Badge tone={session.onBreak ? 'warning' : 'accent'}>
                  {session.onBreak ? <Coffee size={11} /> : <span className="h-1.5 w-1.5 rounded-full bg-current animate-soft-pulse" />}
                  {session.onBreak ? 'On break' : 'Live'}
                </Badge>
              ) : null}
            </div>
            {session ? (
              <dl className="space-y-2 text-[12.5px]">
                <Row label="Check-in" value={formatTime(session.checkInAt, fmt)} />
                <Row
                  label="Check-out"
                  value={session.checkOutAt ? formatTime(session.checkOutAt, fmt) : active ? 'In progress' : '—'}
                />
                <Row label="Session time" value={formatDuration(live.elapsed)} />
                <Row label="Breaks" value={formatDuration(live.breakMs)} />
                <Row label="Net tracked" value={formatDuration(live.net)} strong />
                <div className="my-2 border-t border-border" />
                <Row
                  label="Target time"
                  value={
                    session.status === 'completed'
                      ? session.targetReachedAt
                        ? formatTime(session.targetReachedAt, fmt)
                        : 'Not reached'
                      : session.targetReachedAt
                        ? `${formatTime(session.targetReachedAt, fmt)} · reached`
                        : session.projectedTargetAt
                          ? `≈ ${formatTime(session.projectedTargetAt, fmt)}`
                          : '—'
                  }
                />
                <Row label="Expected" value={formatDuration(targetMs)} />
              </dl>
            ) : (
              <p className="text-[12px] leading-relaxed text-muted">
                No session today. Check in to start tracking and schedule your first activity reminder.
              </p>
            )}
            {active ? (
              <div className="mt-3.5 border-t border-border pt-3">
                <label className="mb-1.5 block text-[11px] font-medium text-muted">Reminder interval</label>
                <Select
                  value={session?.reminderIntervalMinutes ?? 30}
                  onChange={(event) => void changeInterval(Number(event.target.value))}
                  disabled={busy}
                >
                  {[15, 30, 45, 60, 90, 120].map((value) => (
                    <option key={value} value={value}>
                      Every {value} minutes
                    </option>
                  ))}
                  {session &&
                  ![15, 30, 45, 60, 90, 120].includes(session.reminderIntervalMinutes) ? (
                    <option value={session.reminderIntervalMinutes}>
                      Every {session.reminderIntervalMinutes} minutes
                    </option>
                  ) : null}
                </Select>
              </div>
            ) : null}
          </Card>

          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[13px] font-semibold tracking-[-0.01em]">Daily target</h2>
              {live.net >= targetMs && targetMs > 0 ? (
                <Badge tone="success">
                  <CheckCircle2 size={11} /> Complete
                </Badge>
              ) : (
                <span className="text-[11px] tabular-nums text-muted">
                  {Math.max(0, Math.min(100, Math.round(progress)))}%
                </span>
              )}
            </div>
            <div className="mt-3">
              <Progress value={progress} />
              <div className="mt-2 flex items-center justify-between text-[11.5px] text-muted">
                <span>{formatDuration(live.net)} worked</span>
                <span>{formatDuration(targetMs)} target</span>
              </div>
            </div>
            <p className="mt-3 text-[11.5px] leading-relaxed text-muted">
              {targetMs === 0
                ? 'Set an expected duration when you check in.'
                : remainingMs > 0
                  ? `${formatDuration(remainingMs)} of net work remaining. Breaks never count toward the target.`
                  : 'Target reached. WorkLog keeps tracking until you check out.'}
            </p>
            {!active && !session ? (
              <Button variant="primary" className="mt-3 w-full" onClick={() => setCheckInOpen(true)}>
                <Play size={15} /> Check in
              </Button>
            ) : null}
            {session?.status === 'active' && session.onBreak ? (
              <div className="mt-3 flex items-center gap-2 rounded-lg bg-warning-soft px-2.5 py-2 text-[11.5px] text-warning">
                <Pause size={13} /> Timer paused for the break
              </div>
            ) : null}
          </Card>
        </div>
      </div>

      <p className="pb-2 text-center text-[10.5px] text-faint">
        All timestamps use this computer’s local time. Data never leaves this device.
      </p>

      <CheckInDialog open={checkInOpen} onClose={() => setCheckInOpen(false)} />
      <CheckoutDialog open={checkoutOpen} onClose={() => setCheckoutOpen(false)} />
      <ReviewDialog open={reviewOpen} onClose={() => setReviewOpen(false)} />
      <PendingDialog open={pendingOpen} onClose={() => setPendingOpen(false)} />
      <ActivityDialog activity={editing} onClose={() => setEditing(null)} />
    </div>
  )
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className={cn('tabular-nums', strong ? 'font-semibold' : 'font-medium')}>{value}</dd>
    </div>
  )
}
