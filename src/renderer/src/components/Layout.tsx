import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  BarChart3,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Coffee,
  LayoutDashboard,
  ListChecks,
  Monitor,
  Moon,
  Settings as SettingsIcon,
  Sun,
  Timer
} from 'lucide-react'
import type { Snapshot } from '@shared/types'
import { formatClock, formatDateLong, formatDuration } from '@shared/domain/time'
import { useAppStore, toast } from '../store'
import { errorMessage, unwrap } from '../lib/api'
import { cn } from './ui'

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/activities', label: 'Activity logs', icon: ListChecks },
  { to: '/reports', label: 'Reports', icon: BarChart3 },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/settings', label: 'Settings', icon: SettingsIcon }
]

const TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/activities': 'Activity logs',
  '/reports': 'Reports',
  '/calendar': 'Calendar',
  '/settings': 'Settings'
}

function useNow(interval = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), interval)
    return () => clearInterval(id)
  }, [interval])
  return now
}

function themeIcon(theme: 'light' | 'dark' | 'system') {
  if (theme === 'light') return <Sun size={14} />
  if (theme === 'dark') return <Moon size={14} />
  return <Monitor size={14} />
}

function statusOf(snapshot: Snapshot | null): { label: string; tone: string; icon: React.ReactNode } {
  if (!snapshot?.session) {
    return { label: 'Not checked in', tone: 'text-muted bg-surface-3', icon: <Clock3 size={13} /> }
  }
  const session = snapshot.session
  if (session.status === 'completed') {
    return {
      label: `Checked out · ${formatDuration(session.netMs)}`,
      tone: 'text-muted bg-surface-3',
      icon: <CheckCircle2 size={13} />
    }
  }
  if (session.pauseReason === 'stale') {
    return { label: 'Needs review', tone: 'text-danger bg-danger-soft', icon: <Timer size={13} /> }
  }
  if (session.pauseReason === 'reconciling') {
    return { label: 'Unaccounted time', tone: 'text-warning bg-warning-soft', icon: <Timer size={13} /> }
  }
  if (session.onBreak) {
    return { label: 'On break', tone: 'text-warning bg-warning-soft', icon: <Coffee size={13} /> }
  }
  return {
    label: `Working · ${formatDuration(session.netMs + Math.max(0, Date.now() - snapshot.now))}`,
    tone: 'text-success bg-success-soft',
    icon: <span className="h-1.5 w-1.5 rounded-full bg-current animate-soft-pulse" />
  }
}

export function Layout(): React.ReactElement {
  const snapshot = useAppStore((state) => state.snapshot)
  const setSnapshot = useAppStore((state) => state.setSnapshot)
  const now = useNow()
  const location = useLocation()
  const [busy, setBusy] = useState(false)
  const theme = snapshot?.settings.theme ?? 'system'
  const fmt = snapshot?.settings.timeFormat ?? '12h'
  const status = statusOf(snapshot)

  const changeTheme = async (): Promise<void> => {
    if (!snapshot) return
    const next = theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light'
    setBusy(true)
    try {
      const updated = await unwrap(window.worklog.updateSettings({ theme: next }))
      setSnapshot(updated)
      toast.info(`Theme: ${next}`)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full">
      <aside className="flex w-[232px] shrink-0 flex-col border-r border-border bg-surface/70">
        <div className="flex items-center gap-2.5 px-5 pb-5 pt-5">
          <div className="grid h-9 w-9 place-items-center rounded-[11px] bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-[0_2px_6px_rgba(79,70,229,0.35)]">
            <Clock3 size={18} strokeWidth={2.2} />
          </div>
          <div className="leading-tight">
            <div className="text-[14px] font-semibold tracking-[-0.02em]">WorkLog</div>
            <div className="text-[10.5px] uppercase tracking-[0.14em] text-faint">Activity journal</div>
          </div>
        </div>

        <nav className="flex flex-1 flex-col gap-0.5 px-3">
          {NAV.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    'focus-ring group flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors',
                    isActive
                      ? 'bg-accent-soft text-accent-text'
                      : 'text-muted hover:bg-surface-3 hover:text-text'
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon size={16} className={isActive ? 'text-accent' : 'text-faint group-hover:text-muted'} />
                    <span>{item.label}</span>
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>

        <div className="space-y-2 border-t border-border px-3 py-3">
          <button
            type="button"
            onClick={changeTheme}
            disabled={busy}
            className="focus-ring flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-[12px] text-muted hover:bg-surface-3 hover:text-text disabled:opacity-50"
          >
            {themeIcon(theme)}
            <span className="capitalize">{theme} theme</span>
          </button>
          <div className="flex items-center justify-between px-2.5 text-[10.5px] text-faint">
            <span>Local data only</span>
            <span>v{snapshot?.version ?? '0.1.0'}</span>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-border bg-surface/50 px-7">
          <div className="text-[12.5px] font-medium text-muted">{TITLES[location.pathname] ?? 'WorkLog'}</div>
          <div className="flex items-center gap-4">
            <div className={cn('inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium', status.tone)}>
              {status.icon}
              {status.label}
            </div>
            <div className="hidden items-center gap-2 text-[12px] text-muted md:flex">
              <span>{formatDateLong(now)}</span>
              <span className="text-faint">·</span>
              <span className="tabular-nums">{formatClock(now, fmt)}</span>
            </div>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1180px] px-7 py-7">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
