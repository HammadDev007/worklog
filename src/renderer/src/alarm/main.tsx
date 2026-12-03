import { useCallback, useEffect, useRef, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { AlertTriangle, BellRing, Check, Clock3, Loader2, Square } from 'lucide-react'
import type { ActivityDTO, AlarmWindowState } from '@shared/types'
import { formatCountdown, formatRange, formatTime } from '@shared/domain/time'
import { errorMessage } from '../lib/api'
import { cn } from '../components/ui'
import '../styles.css'

type Phase = 'loading' | 'ringing' | 'entry' | 'saved'

function AlarmApp(): React.ReactElement {
  const [state, setState] = useState<AlarmWindowState | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [activity, setActivity] = useState<ActivityDTO | null>(null)
  const [deadline, setDeadline] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const load = useCallback(async () => {
    try {
      const result = await window.worklog.alarmState()
      if (!result.ok) {
        setError(result.error.message)
        return
      }
      const data = result.data
      setState(data)
      if (!data.payload) {
        setPhase('loading')
        return
      }
      const pending = data.pending.find((entry) => entry.activity.id === data.activity?.id) ?? data.pending[0] ?? null
      if (pending) {
        setActivity(pending.activity)
        setDeadline(pending.deadlineAt)
        setPhase(data.ringing ? 'ringing' : 'entry')
      } else {
        setPhase('saved')
        setTimeout(() => void window.worklog.closeAlarm(), 900)
      }
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }, [])

  useEffect(() => {
    void load()
    const offRing = window.worklog.onAlarm(() => {
      setPhase('ringing')
      setText('')
      void load()
    })
    const offRefresh = window.worklog.onAlarmRefresh(() => {
      void load()
    })
    return () => {
      offRing()
      offRefresh()
    }
  }, [load])

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    if (phase === 'entry') {
      const timer = setTimeout(() => textareaRef.current?.focus(), 80)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [phase, activity?.id])

  useEffect(() => {
    if (phase !== 'entry' || !deadline) return
    if (deadline <= now) {
      // The main process auto-saves within its tick; refresh to pick it up.
      void load()
    }
  }, [deadline, now, phase, load])

  const acknowledge = async (): Promise<void> => {
    if (!state?.payload) return
    setBusy(true)
    setError(null)
    try {
      const result = await window.worklog.acknowledge(state.payload.reminderId)
      if (!result.ok) throw new Error(result.error.message)
      setPhase('entry')
      const next = await window.worklog.alarmState()
      if (next.ok) {
        const pending =
          next.data.pending.find((entry) => entry.activity.id === next.data.activity?.id) ?? next.data.pending[0]
        if (pending) {
          setActivity(pending.activity)
          setDeadline(pending.deadlineAt)
        }
      }
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  const save = async (): Promise<void> => {
    if (!activity) return
    if (!text.trim()) {
      setError('Write a short note before saving.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await window.worklog.saveActivity(activity.id, text.trim())
      if (!result.ok) throw new Error(result.error.message)
      const next = await window.worklog.alarmState()
      if (!next.ok) throw new Error(next.error.message)
      const remaining = next.data.pending
      if (remaining.length) {
        setActivity(remaining[0].activity)
        setDeadline(remaining[0].deadlineAt)
        setText('')
        setPhase('entry')
      } else {
        setPhase('saved')
        setTimeout(() => void window.worklog.closeAlarm(), 900)
      }
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  const openDashboard = (): void => {
    void window.worklog.openDashboard()
    void window.worklog.closeAlarm()
  }

  const payload = state?.payload
  const fmt = state?.settings.timeFormat ?? '12h'
  const remaining = deadline ? Math.max(0, deadline - now) : 0
  const pendingCount = state?.pending.length ?? 0

  return (
    <div className="relative flex h-full flex-col bg-[#0b1020] text-slate-100 selection:bg-indigo-500/40">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[240px] bg-[radial-gradient(80%_100%_at_50%_0%,rgba(99,102,241,0.32),transparent_70%)]"
        aria-hidden
      />
      <header
        className="relative flex items-center justify-between px-5 pt-4"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <div className="flex items-center gap-2">
          <div className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600">
            <Clock3 size={14} />
          </div>
          <span className="text-[12px] font-semibold tracking-[-0.01em] text-slate-200">WorkLog</span>
        </div>
        <span className="text-[11px] tabular-nums text-slate-500">{formatTime(now, fmt)}</span>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col px-5 pb-5 pt-3">
        {phase === 'ringing' ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <div className="animate-ring-pulse mb-5 grid h-20 w-20 place-items-center rounded-full bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-400/30">
              <BellRing size={34} />
            </div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-indigo-300">Activity reminder</div>
            <h1 className="mt-2 text-[24px] font-semibold tracking-[-0.03em]">What have you been working on?</h1>
            <p className="mt-2 max-w-[300px] text-[12px] leading-relaxed text-slate-400">
              {payload
                ? `${formatRange(payload.scheduledAt, payload.scheduledAt, fmt).split(' – ')[0]} check-in · log the interval before it slips away.`
                : 'Log this interval before it slips away.'}
            </p>
            {pendingCount > 1 ? (
              <div className="mt-3 rounded-full border border-amber-400/25 bg-amber-400/10 px-3 py-1 text-[11px] text-amber-200">
                {pendingCount} entries waiting
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => void acknowledge()}
              disabled={busy}
              className="focus-ring mt-7 inline-flex h-12 w-full max-w-[280px] items-center justify-center gap-2 rounded-xl bg-indigo-500 text-[14px] font-semibold text-white shadow-[0_10px_30px_rgba(79,70,229,0.45)] transition-colors hover:bg-indigo-400 disabled:opacity-60"
            >
              {busy ? <Loader2 size={17} className="animate-spin" /> : <Square size={15} />}
              Stop alarm
            </button>
            <p className="mt-3 text-[10.5px] text-slate-500">The alarm keeps ringing until you stop it.</p>
          </div>
        ) : null}

        {phase === 'entry' && activity ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="mt-1">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-indigo-300">Activity entry</div>
              <h1 className="mt-1.5 text-[19px] font-semibold leading-tight tracking-[-0.025em]">
                What have you been working on?
              </h1>
              <p className="mt-1.5 text-[11.5px] text-slate-400">
                {formatRange(activity.periodStartAt, activity.periodEndAt, fmt)}
                <span className="mx-1.5 text-slate-600">·</span>
                {Math.round((activity.periodEndAt - activity.periodStartAt) / 60000)} min
              </p>
            </div>

            <textarea
              ref={textareaRef}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Describe what you worked on during this period…"
              maxLength={4000}
              className="focus-ring mt-4 min-h-[130px] flex-1 resize-none rounded-xl border border-slate-700/70 bg-slate-900/70 px-3.5 py-3 text-[13px] leading-relaxed text-slate-100 placeholder:text-slate-600 focus:border-indigo-400/60"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void save()
              }}
            />

            {error ? (
              <div className="mt-2 flex items-start gap-2 rounded-lg border border-rose-400/25 bg-rose-400/10 px-3 py-2 text-[11.5px] text-rose-200">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                {error}
              </div>
            ) : null}

            <div className="mt-3 flex items-center justify-between text-[10.5px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <Clock3 size={12} />
                Auto-saves “No activity reported” in{' '}
                <span className={cn('font-semibold tabular-nums', remaining < 60000 && 'text-amber-300')}>
                  {formatCountdown(remaining)}
                </span>
              </span>
              {pendingCount > 1 ? <span className="text-amber-300/90">{pendingCount} pending</span> : null}
            </div>

            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={openDashboard}
                className="focus-ring inline-flex h-11 items-center justify-center rounded-xl border border-slate-700 px-4 text-[12.5px] font-medium text-slate-300 hover:bg-slate-800/60"
              >
                Dashboard
              </button>
              <button
                type="button"
                onClick={() => void save()}
                disabled={busy || !text.trim()}
                className="focus-ring inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-indigo-500 text-[13.5px] font-semibold text-white shadow-[0_8px_24px_rgba(79,70,229,0.4)] transition-colors hover:bg-indigo-400 disabled:opacity-50"
              >
                {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
                Save activity
              </button>
            </div>
            <p className="mt-2 text-center text-[10px] text-slate-600">Ctrl + Enter to save</p>
          </div>
        ) : null}

        {phase === 'saved' ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <div className="mb-4 grid h-16 w-16 place-items-center rounded-full bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/25">
              <Check size={28} />
            </div>
            <h1 className="text-[17px] font-semibold">Saved</h1>
            <p className="mt-1 text-[11.5px] text-slate-400">Back to your day.</p>
          </div>
        ) : null}

        {phase === 'loading' ? (
          <div className="flex flex-1 items-center justify-center gap-2 text-[12px] text-slate-500">
            <Loader2 size={15} className="animate-spin" /> Preparing…
          </div>
        ) : null}

        {error && phase !== 'entry' ? (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-400/25 bg-rose-400/10 px-3 py-2 text-[11.5px] text-rose-200">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            {error}
          </div>
        ) : null}
      </div>
    </div>
  )
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(<AlarmApp />)
