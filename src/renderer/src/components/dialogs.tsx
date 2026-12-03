import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, Coffee, PencilLine, Play, Timer, X } from 'lucide-react'
import type { ActivityDTO } from '@shared/types'
import { AUTO_SAVE_TEXT, DURATION_PRESETS, INTERVAL_PRESETS } from '@shared/constants'
import { formatCountdown, formatDuration, formatRange, formatTime } from '@shared/domain/time'
import { netMs, sumBreaks } from '@shared/domain/schedule'
import { useAppStore, toast } from '../store'
import { errorMessage, unwrap } from '../lib/api'
import { Badge, Button, Dialog, Field, Input, Segmented, Textarea, cn } from './ui'

function toHoursMinutes(total: number): { hours: number; minutes: number } {
  return { hours: Math.floor(total / 60), minutes: total % 60 }
}

export function CheckInDialog({ open, onClose }: { open: boolean; onClose: () => void }): React.ReactElement | null {
  const snapshot = useAppStore((state) => state.snapshot)
  const setSnapshot = useAppStore((state) => state.setSnapshot)
  const settings = snapshot?.settings
  const [durationMode, setDurationMode] = useState<'preset' | 'custom'>('preset')
  const [preset, setPreset] = useState(300)
  const [hours, setHours] = useState(5)
  const [minutes, setMinutes] = useState(0)
  const [intervalMode, setIntervalMode] = useState<'preset' | 'custom'>('preset')
  const [interval, setInterval] = useState(30)
  const [customInterval, setCustomInterval] = useState(30)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open || !settings) return
    const preferred = settings.defaultWorkingDurationMinutes
    if ((DURATION_PRESETS as readonly number[]).includes(preferred)) {
      setDurationMode('preset')
      setPreset(preferred)
    } else {
      setDurationMode('custom')
      const split = toHoursMinutes(preferred)
      setHours(split.hours)
      setMinutes(split.minutes)
    }
    const preferredInterval = settings.defaultReminderIntervalMinutes
    if ((INTERVAL_PRESETS as readonly number[]).includes(preferredInterval)) {
      setIntervalMode('preset')
      setInterval(preferredInterval)
      setCustomInterval(preferredInterval)
    } else {
      setIntervalMode('custom')
      setCustomInterval(preferredInterval)
    }
  }, [open, settings])

  const expectedMinutes = durationMode === 'preset' ? preset : Math.max(0, hours * 60 + minutes)
  const intervalMinutes = intervalMode === 'preset' ? interval : customInterval
  const now = Date.now()

  const submit = async (): Promise<void> => {
    if (expectedMinutes < 1) {
      toast.error('Choose a working duration of at least one minute.')
      return
    }
    if (intervalMinutes < 1) {
      toast.error('Choose a reminder interval of at least one minute.')
      return
    }
    setBusy(true)
    try {
      const next = await unwrap(window.worklog.checkIn({ expectedMinutes, intervalMinutes }))
      setSnapshot(next)
      toast.success(`Checked in · reminders every ${intervalMinutes} min`)
      onClose()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  if (!settings) return null

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Start your workday"
      description="Set an expected duration and how often WorkLog should ask what you are working on."
      width="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void submit()} loading={busy}>
            <Play size={15} /> Check in
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <section>
          <div className="mb-2 flex items-center justify-between">
            <div>
              <div className="text-[13px] font-medium">Working duration</div>
              <div className="text-[11.5px] text-muted">A target, not an automatic checkout.</div>
            </div>
            <div className="text-[15px] font-semibold tabular-nums">{formatDuration(expectedMinutes * 60000)}</div>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {DURATION_PRESETS.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setDurationMode('preset')
                  setPreset(value)
                }}
                className={cn(
                  'focus-ring h-9 rounded-xl border text-[12.5px] font-medium transition-colors',
                  durationMode === 'preset' && preset === value
                    ? 'border-accent/40 bg-accent-soft text-accent-text'
                    : 'border-border bg-surface text-muted hover:bg-surface-2'
                )}
              >
                {value / 60} hours
              </button>
            ))}
            <button
              type="button"
              onClick={() => setDurationMode('custom')}
              className={cn(
                'focus-ring h-9 rounded-xl border text-[12.5px] font-medium transition-colors',
                durationMode === 'custom'
                  ? 'border-accent/40 bg-accent-soft text-accent-text'
                  : 'border-border bg-surface text-muted hover:bg-surface-2'
              )}
            >
              Custom
            </button>
          </div>
          {durationMode === 'custom' ? (
            <div className="mt-2.5 grid grid-cols-2 gap-3">
              <Field label="Hours">
                <Input
                  type="number"
                  min={0}
                  max={24}
                  value={hours}
                  data-autofocus
                  onChange={(event) => setHours(Math.max(0, Math.min(24, Number(event.target.value) || 0)))}
                />
              </Field>
              <Field label="Minutes">
                <Input
                  type="number"
                  min={0}
                  max={59}
                  value={minutes}
                  onChange={(event) => setMinutes(Math.max(0, Math.min(59, Number(event.target.value) || 0)))}
                />
              </Field>
            </div>
          ) : null}
        </section>

        <section className="border-t border-border pt-4">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <div className="text-[13px] font-medium">Activity reminders</div>
              <div className="text-[11.5px] text-muted">Change this later without losing the schedule.</div>
            </div>
            <div className="text-[15px] font-semibold tabular-nums">every {intervalMinutes} min</div>
          </div>
          <div className="grid grid-cols-5 gap-2">
            {INTERVAL_PRESETS.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setIntervalMode('preset')
                  setInterval(value)
                }}
                className={cn(
                  'focus-ring h-9 rounded-xl border text-[12.5px] font-medium transition-colors',
                  intervalMode === 'preset' && interval === value
                    ? 'border-accent/40 bg-accent-soft text-accent-text'
                    : 'border-border bg-surface text-muted hover:bg-surface-2'
                )}
              >
                {value}m
              </button>
            ))}
            <button
              type="button"
              onClick={() => setIntervalMode('custom')}
              className={cn(
                'focus-ring h-9 rounded-xl border text-[12.5px] font-medium transition-colors',
                intervalMode === 'custom'
                  ? 'border-accent/40 bg-accent-soft text-accent-text'
                  : 'border-border bg-surface text-muted hover:bg-surface-2'
              )}
            >
              Custom
            </button>
          </div>
          {intervalMode === 'custom' ? (
            <div className="mt-2.5 max-w-[180px]">
              <Field label="Interval (minutes)" hint="1–720">
                <Input
                  type="number"
                  min={1}
                  max={720}
                  value={customInterval}
                  data-autofocus
                  onChange={(event) =>
                    setCustomInterval(Math.max(1, Math.min(720, Number(event.target.value) || 1)))
                  }
                />
              </Field>
            </div>
          ) : null}
        </section>

        <section className="rounded-xl border border-border bg-surface-2 px-4 py-3">
          <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">
            <Check size={13} /> Confirmation
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[12.5px]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Date</dt>
              <dd className="font-medium">{new Date(now).toLocaleDateString(undefined, { dateStyle: 'medium' })}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Time</dt>
              <dd className="font-medium tabular-nums">{formatTime(now, settings.timeFormat)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Expected</dt>
              <dd className="font-medium">{formatDuration(expectedMinutes * 60000)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">First reminder</dt>
              <dd className="font-medium tabular-nums">
                {formatTime(now + intervalMinutes * 60000, settings.timeFormat)}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </Dialog>
  )
}

export function CheckoutDialog({ open, onClose }: { open: boolean; onClose: () => void }): React.ReactElement | null {
  const snapshot = useAppStore((state) => state.snapshot)
  const setSnapshot = useAppStore((state) => state.setSnapshot)
  const [busy, setBusy] = useState(false)
  const [notes, setNotes] = useState<Record<number, string>>({})
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!open) return
    setNotes({})
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [open])

  const session = snapshot?.session
  const pending = snapshot?.pending ?? []
  const breaks = snapshot?.breaks ?? []
  const fmt = snapshot?.settings.timeFormat ?? '12h'

  const totals = useMemo(() => {
    if (!session) return null
    const elapsed = Math.max(0, now - session.checkInAt)
    const breakMs = sumBreaks(breaks, now, 'break')
    const gapMs = sumBreaks(breaks, now, 'system_gap')
    const net = Math.max(0, elapsed - breakMs - gapMs)
    return { elapsed, breakMs, net }
  }, [session, breaks, now])

  if (!session || !totals) return null

  const submit = async (): Promise<void> => {
    setBusy(true)
    try {
      for (const [id, text] of Object.entries(notes)) {
        if (!text.trim()) continue
        await unwrap(window.worklog.saveActivity(Number(id), text))
      }
      const next = await unwrap(window.worklog.checkOut())
      setSnapshot(next)
      toast.success('Session saved. Have a good evening.')
      onClose()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Check out"
      description={
        pending.length
          ? 'Resolve the pending activity entries before closing the session.'
          : 'This ends the session. Your history stays available and editable.'
      }
      width="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Keep working
          </Button>
          <Button variant="primary" onClick={() => void submit()} loading={busy}>
            <Check size={15} /> Check out
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {pending.length ? (
          <div className="space-y-3">
            {pending.map((entry) => (
              <div key={entry.activity.id} className="rounded-xl border border-border bg-surface-2 p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="text-[12px] font-medium">
                    {formatRange(entry.activity.periodStartAt, entry.activity.periodEndAt, fmt)}
                  </div>
                  <Badge tone="warning">Pending</Badge>
                </div>
                <Textarea
                  value={notes[entry.activity.id] ?? ''}
                  onChange={(event) => setNotes((current) => ({ ...current, [entry.activity.id]: event.target.value }))}
                  placeholder="Leave blank to record “No activity reported”."
                  className="min-h-[70px]"
                />
              </div>
            ))}
            <p className="text-[11.5px] leading-relaxed text-muted">
              Blank entries are saved as “{AUTO_SAVE_TEXT}” so no interval is lost.
            </p>
          </div>
        ) : null}

        <div className="rounded-xl border border-border bg-surface-2 px-4 py-3">
          <dl className="space-y-2 text-[12.5px]">
            <div className="flex justify-between">
              <dt className="text-muted">Check-in</dt>
              <dd className="tabular-nums">{formatTime(session.checkInAt, fmt)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Check-out</dt>
              <dd className="tabular-nums">{formatTime(now, fmt)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Session duration</dt>
              <dd className="tabular-nums">{formatDuration(totals.elapsed)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Breaks</dt>
              <dd className="tabular-nums">{formatDuration(totals.breakMs)}</dd>
            </div>
            <div className="flex justify-between border-t border-border pt-2 text-[13px] font-semibold">
              <dt>Net tracked</dt>
              <dd className="tabular-nums">{formatDuration(totals.net)}</dd>
            </div>
          </dl>
        </div>
        {session.onBreak ? (
          <div className="flex items-start gap-2 rounded-xl border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-[12px] text-warning">
            <Coffee size={15} className="mt-0.5 shrink-0" />
            The active break will be closed at checkout.
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}

export function ActivityDialog({
  activity,
  onClose
}: {
  activity: ActivityDTO | null
  onClose: () => void
}): React.ReactElement | null {
  const snapshot = useAppStore((state) => state.snapshot)
  const setSnapshot = useAppStore((state) => state.setSnapshot)
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setDescription(activity?.description ?? '')
  }, [activity])

  if (!activity) return null
  const fmt = snapshot?.settings.timeFormat ?? '12h'

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const next = await unwrap(window.worklog.editActivity(activity.id, description.trim()))
      setSnapshot(next)
      toast.success('Activity updated.')
      onClose()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={true}
      onClose={onClose}
      title="Edit activity"
      description={`${formatRange(activity.periodStartAt, activity.periodEndAt, fmt)} · ${
        activity.isAutoGenerated ? 'auto-generated' : 'recorded'
      }`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy}>
            <PencilLine size={15} /> Save changes
          </Button>
        </>
      }
    >
      <Field label="What did you work on?" hint={`${description.length}/4000`}>
        <Textarea
          autoFocus
          value={description}
          maxLength={4000}
          onChange={(event) => setDescription(event.target.value)}
          className="min-h-[120px]"
        />
      </Field>
      {activity.isAutoGenerated ? (
        <p className="mt-3 text-[11.5px] leading-relaxed text-muted">
          This entry was generated automatically. Editing it keeps an “edited” marker in the record.
        </p>
      ) : null}
    </Dialog>
  )
}

export function PendingDialog({ open, onClose }: { open: boolean; onClose: () => void }): React.ReactElement | null {
  const snapshot = useAppStore((state) => state.snapshot)
  const setSnapshot = useAppStore((state) => state.setSnapshot)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const entry = snapshot?.pending[0]

  useEffect(() => {
    setText('')
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [entry?.activity.id, open])

  useEffect(() => {
    if (open && snapshot && snapshot.pending.length === 0) onClose()
  }, [open, snapshot?.pending.length, onClose])

  if (!entry) return null
  const fmt = snapshot?.settings.timeFormat ?? '12h'
  const remaining = Math.max(0, entry.deadlineAt - now)

  const save = async (): Promise<void> => {
    if (!text.trim()) {
      toast.error('Describe what you worked on first.')
      return
    }
    setBusy(true)
    try {
      const next = await unwrap(window.worklog.saveActivity(entry.activity.id, text.trim()))
      setSnapshot(next)
      toast.success('Activity saved.')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Activity entry waiting"
      description={`${formatRange(entry.activity.periodStartAt, entry.activity.periodEndAt, fmt)} · ${Math.round(
        (entry.activity.periodEndAt - entry.activity.periodStartAt) / 60000
      )} min`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Later
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy}>
            <Check size={15} /> Save activity
          </Button>
        </>
      }
    >
      <Field label="What have you been working on?" hint={`${text.length}/4000`}>
        <Textarea
          autoFocus
          value={text}
          maxLength={4000}
          onChange={(event) => setText(event.target.value)}
          placeholder="Describe what you worked on during this period…"
          className="min-h-[130px]"
        />
      </Field>
      <div className="mt-2 flex items-center justify-between text-[11px] text-faint">
        <span className="inline-flex items-center gap-1.5">
          <Timer size={12} /> Auto-saves “{AUTO_SAVE_TEXT}” in {formatCountdown(remaining)}
        </span>
        {snapshot && snapshot.pending.length > 1 ? (
          <span className="text-warning">{snapshot.pending.length} entries pending</span>
        ) : null}
      </div>
    </Dialog>
  )
}

export function ReviewDialog({ open, onClose }: { open: boolean; onClose: () => void }): React.ReactElement | null {
  const snapshot = useAppStore((state) => state.snapshot)
  const setSnapshot = useAppStore((state) => state.setSnapshot)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'describe' | 'away' | 'perSlot'>('describe')
  const [description, setDescription] = useState('')
  const [entries, setEntries] = useState<Record<number, string>>({})
  const [checkoutOpen, setCheckoutOpen] = useState(false)

  const review = snapshot?.review
  const fmt = snapshot?.settings.timeFormat ?? '12h'

  useEffect(() => {
    if (!open) return
    setMode('describe')
    setDescription('')
    setEntries({})
  }, [open])

  if (!review) return null

  const stale = review.reason === 'stale'

  const submit = async (): Promise<void> => {
    setBusy(true)
    try {
      const next = await unwrap(
        window.worklog.reconcile({
          mode,
          description: mode === 'describe' ? description : undefined,
          entries:
            mode === 'perSlot'
              ? Object.entries(entries).map(([id, text]) => ({ activityId: Number(id), description: text }))
              : undefined
        })
      )
      setSnapshot(next)
      toast.success(stale ? 'Reminders resumed.' : 'Unaccounted time reconciled.')
      onClose()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const resume = async (): Promise<void> => {
    setBusy(true)
    try {
      const next = await unwrap(window.worklog.continueReview())
      setSnapshot(next)
      toast.success('Reminders resumed.')
      onClose()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={stale ? 'Reminders are paused' : 'Unaccounted time'}
      description={
        stale
          ? 'Three activity entries were missed in a row. WorkLog stopped generating new records so your journal stays honest.'
          : `${review.count} reminder ${review.count === 1 ? 'interval was' : 'intervals were'} missed while the computer was unavailable.`
      }
      width="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Later
          </Button>
          {stale ? (
            <>
              <Button variant="secondary" onClick={() => setCheckoutOpen(true)} disabled={busy}>
                Check out
              </Button>
              <Button variant="primary" onClick={() => void resume()} loading={busy}>
                <Play size={15} /> Continue working
              </Button>
            </>
          ) : (
            <Button variant="primary" onClick={() => void submit()} loading={busy}>
              <Check size={15} /> Reconcile and resume
            </Button>
          )}
        </>
      }
    >
      {stale ? (
        <div className="space-y-3 text-[12.5px] leading-relaxed text-muted">
          <div className="flex items-start gap-2 rounded-xl border border-warning/25 bg-warning-soft px-3.5 py-3 text-warning">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <div>
              No activity reminders are being generated. Your session timer is still running, so no work time is lost.
            </div>
          </div>
          <p>
            Continuing restarts the reminder clock from now. Checking out keeps every saved record and closes the session
            at the current time.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-surface-2 px-4 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Unaccounted block</div>
            <div className="mt-1 text-[13px] font-medium">
              {review.from && review.to ? formatRange(review.from, review.to, fmt) : '—'}
            </div>
            <div className="mt-0.5 text-[11.5px] text-muted">
              {review.count} intervals · original reminder times preserved
            </div>
          </div>

          <Segmented
            value={mode}
            onChange={(value) => setMode(value)}
            options={[
              { value: 'describe', label: 'One note' },
              { value: 'perSlot', label: 'Per interval' },
              { value: 'away', label: 'I was away' }
            ]}
            className="w-full [&>button]:flex-1"
          />

          {mode === 'describe' ? (
            <Field label="What were you working on?" hint="Covers the whole block">
              <Textarea
                autoFocus
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Describe the work covered by these missed reminders…"
                className="min-h-[110px]"
              />
            </Field>
          ) : null}

          {mode === 'away' ? (
            <div className="flex items-start gap-2 rounded-xl border border-border bg-surface-2 px-3.5 py-3 text-[12.5px] leading-relaxed text-muted">
              <Coffee size={15} className="mt-0.5 shrink-0" />
              The block is recorded as unavailable time. It is excluded from net working time and shown separately from
              user breaks.
            </div>
          ) : null}

          {mode === 'perSlot' ? (
            <div className="max-h-[260px] space-y-2 overflow-y-auto pr-1">
              {review.activities.map((activity) => (
                <div key={activity.id} className="rounded-xl border border-border bg-surface-2 p-3">
                  <div className="mb-1.5 flex items-center justify-between text-[11.5px] text-muted">
                    <span>{formatRange(activity.periodStartAt, activity.periodEndAt, fmt)}</span>
                    <Timer size={13} />
                  </div>
                  <Input
                    value={entries[activity.id] ?? ''}
                    placeholder="What did you do?"
                    onChange={(event) =>
                      setEntries((current) => ({ ...current, [activity.id]: event.target.value }))
                    }
                  />
                </div>
              ))}
              <p className="text-[11px] text-muted">Blank intervals are saved as “{AUTO_SAVE_TEXT}”.</p>
            </div>
          ) : null}

          <div className="flex items-center justify-between border-t border-border pt-3 text-[11.5px] text-muted">
            <span>Reminders restart from the moment you reconcile.</span>
            <button
              type="button"
              onClick={() => setCheckoutOpen(true)}
              className="focus-ring inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-danger hover:bg-danger-soft"
            >
              <X size={12} /> Check out instead
            </button>
          </div>
        </div>
      )}
      <CheckoutDialog open={checkoutOpen} onClose={() => setCheckoutOpen(false)} />
    </Dialog>
  )
}
