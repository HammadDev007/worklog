import { useEffect } from 'react'
import { HashRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { useAppStore } from './store'
import { Layout } from './components/Layout'
import { Button, Spinner, Toaster } from './components/ui'
import { Dashboard } from './pages/Dashboard'
import { Activities } from './pages/Activities'
import { Reports } from './pages/Reports'
import { Calendar } from './pages/Calendar'
import { Settings } from './pages/Settings'

function useTheme(): void {
  const theme = useAppStore((state) => state.snapshot?.settings.theme ?? 'system')
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      document.documentElement.classList.toggle('dark', dark)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

function NavigationBridge(): null {
  const navigate = useNavigate()
  useEffect(() => {
    return window.worklog.onNavigate((page) => {
      const target = page.startsWith('/') ? page : `/${page}`
      navigate(target)
    })
  }, [navigate])
  return null
}

export default function App(): React.ReactElement {
  const snapshot = useAppStore((state) => state.snapshot)
  const ready = useAppStore((state) => state.ready)
  const error = useAppStore((state) => state.error)
  const refresh = useAppStore((state) => state.refresh)
  const setSnapshot = useAppStore((state) => state.setSnapshot)

  useTheme()

  useEffect(() => {
    void refresh()
    const unsubscribe = window.worklog.onState((next) => setSnapshot(next))
    return unsubscribe
  }, [refresh, setSnapshot])

  if (!ready && !snapshot) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner label="Opening your journal…" />
      </div>
    )
  }

  if (!snapshot) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
          <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-2xl bg-danger-soft text-danger">
            <AlertTriangle size={20} />
          </div>
          <h1 className="text-[15px] font-semibold">WorkLog could not start</h1>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{error ?? 'The local database is unavailable.'}</p>
          <div className="mt-4 flex justify-center">
            <Button variant="primary" onClick={() => void refresh()}>
              <RefreshCw size={15} /> Try again
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <HashRouter>
      <NavigationBridge />
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="activities" element={<Activities />} />
          <Route path="reports" element={<Reports />} />
          <Route path="calendar" element={<Calendar />} />
          <Route path="settings" element={<Settings />} />
        </Route>
      </Routes>
      <Toaster />
    </HashRouter>
  )
}
