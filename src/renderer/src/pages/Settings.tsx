import { useEffect, useState } from 'react'
import { DateTime } from 'luxon'
import {
  Bell,
  Database,
  Download,
  HardDriveDownload,
  Loader2,
  MonitorCog,
  Palette,
  Settings2,
  ShieldCheck,
  Upload,
  Volume2
} from 'lucide-react'
import type { BackupFile, SettingsDTO } from '@shared/types'
import { ALARM_SOUNDS } from '@shared/constants'
import { useAppStore, toast } from '../store'
import { errorMessage, unwrap } from '../lib/api'
import { Button, Card, Input, Segmented, Select, Switch, cn } from '../components/ui'

function Section({
  title,
  description,
  icon,
  children
}: {
  title: string
  description: string
  icon: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-start gap-3 border-b border-border px-5 py-4">
        <div className="mt-0.5 grid h-8 w-8 place-items-center rounded-lg bg-accent-soft text-accent-text">{icon}</div>
        <div>
          <h2 className="text-[13.5px] font-semibold tracking-[-0.01em]">{title}</h2>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">{description}</p>
        </div>
      </div>
      <div className="px-5 py-2">{children}</div>
    </Card>
  )
}

function Row({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-border py-3 last:border-0">
      <div className="min-w-0">
        <div className="text-[12.5px] font-medium text-text">{label}</div>
        {hint ? <div className="mt-0.5 text-[11px] leading-relaxed text-muted">{hint}</div> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function DurationSetting({
  value,
  disabled,
  onCommit
}: {
  value: number
  disabled?: boolean
  onCommit: (minutes: number) => void
}) {
  const presets = [240, 300, 360]
  const isPreset = presets.includes(value)
  const [hours, setHours] = useState(Math.floor(value / 60))
  const [minutes, setMinutes] = useState(value % 60)

  useEffect(() => {
    setHours(Math.floor(value / 60))
    setMinutes(value % 60)
  }, [value])

  const commitCustom = (): void => {
    const total = Math.max(1, Math.min(1440, hours * 60 + minutes))
    if (total !== value) onCommit(total)
  }

  return (
    <div className="flex items-center gap-2">
      <Select
        value={isPreset ? String(value) : 'custom'}
        disabled={disabled}
        onChange={(event) => {
          if (event.target.value === 'custom') onCommit(480)
          else onCommit(Number(event.target.value))
        }}
        className="w-[132px]"
      >
        {presets.map((preset) => (
          <option key={preset} value={preset}>
            {preset / 60} hours
          </option>
        ))}
        <option value="custom">Custom…</option>
      </Select>
      {!isPreset ? (
        <div className="flex items-center gap-1.5">
          <Input
            type="number"
            min={0}
            max={24}
            value={hours}
            disabled={disabled}
            onChange={(event) => setHours(Math.max(0, Math.min(24, Number(event.target.value) || 0)))}
            onBlur={commitCustom}
            onKeyDown={(event) => event.key === 'Enter' && commitCustom()}
            className="h-8 w-[62px] text-center tabular-nums"
          />
          <span className="text-[11px] text-muted">h</span>
          <Input
            type="number"
            min={0}
            max={59}
            value={minutes}
            disabled={disabled}
            onChange={(event) => setMinutes(Math.max(0, Math.min(59, Number(event.target.value) || 0)))}
            onBlur={commitCustom}
            onKeyDown={(event) => event.key === 'Enter' && commitCustom()}
            className="h-8 w-[62px] text-center tabular-nums"
          />
          <span className="text-[11px] text-muted">m</span>
        </div>
      ) : null}
    </div>
  )
}

export function Settings(): React.ReactElement {
  const snapshot = useAppStore((state) => state.snapshot)
  const setSnapshot = useAppStore((state) => state.setSnapshot)
  const [busy, setBusy] = useState(false)
  const [backups, setBackups] = useState<BackupFile[]>([])
  const [volumeDraft, setVolumeDraft] = useState(70)

  const settings: SettingsDTO | undefined = snapshot?.settings

  useEffect(() => {
    if (settings) setVolumeDraft(settings.alarmVolume)
  }, [settings?.alarmVolume])

  useEffect(() => {
    unwrap(window.worklog.listBackups())
      .then(setBackups)
      .catch(() => undefined)
  }, [])

  const update = async (patch: Partial<SettingsDTO>, message?: string): Promise<void> => {
    setBusy(true)
    try {
      const next = await unwrap(window.worklog.updateSettings(patch))
      setSnapshot(next)
      if (message) toast.success(message)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const createBackup = async (): Promise<void> => {
    setBusy(true)
    try {
      const file = await unwrap(window.worklog.createBackup())
      if (file) {
        setBackups(await unwrap(window.worklog.listBackups()))
        toast.success(`Backup saved · ${file.name}`)
      }
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const restore = async (): Promise<void> => {
    setBusy(true)
    try {
      const result = await unwrap(window.worklog.restoreBackup())
      if (result?.restored) toast.info('Database restored. Restarting WorkLog…')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const exportJson = async (): Promise<void> => {
    setBusy(true)
    try {
      const result = await unwrap(window.worklog.exportJson())
      if (result) toast.success(`Full data exported · ${result.path}`)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  if (!settings) return <div />

  return (
    <div className="space-y-4 pb-4">
      <header className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.03em]">Settings</h1>
          <p className="mt-1 text-[12.5px] text-muted">Preferences apply immediately — nothing is stored in the cloud.</p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-[11px] text-faint">
          <ShieldCheck size={13} /> Local only
        </span>
      </header>

      <div className="grid gap-4 xl:grid-cols-2">
        <Section
          title="Work defaults"
          description="Used to pre-fill the check-in dialog."
          icon={<Settings2 size={16} />}
        >
          <Row label="Expected working duration" hint="A target, never an automatic checkout.">
            <DurationSetting
              value={settings.defaultWorkingDurationMinutes}
              disabled={busy}
              onCommit={(minutes) => void update({ defaultWorkingDurationMinutes: minutes })}
            />
          </Row>
          <Row label="Reminder interval" hint="Default for new sessions. Adjust the current session on the dashboard.">
            <Select
              value={String(settings.defaultReminderIntervalMinutes)}
              disabled={busy}
              onChange={(event) => void update({ defaultReminderIntervalMinutes: Number(event.target.value) })}
              className="w-[132px]"
            >
              {[15, 30, 45, 60, 90, 120].map((value) => (
                <option key={value} value={value}>
                  Every {value} min
                </option>
              ))}
              {![15, 30, 45, 60, 90, 120].includes(settings.defaultReminderIntervalMinutes) ? (
                <option value={settings.defaultReminderIntervalMinutes}>
                  Every {settings.defaultReminderIntervalMinutes} min
                </option>
              ) : null}
            </Select>
          </Row>
          <Row label="Pause after repeated misses" hint="Stops generating records after N unanswered reminders.">
            <Select
              value={String(settings.staleAfterTimeouts)}
              disabled={busy}
              onChange={(event) => void update({ staleAfterTimeouts: Number(event.target.value) })}
              className="w-[132px]"
            >
              {[2, 3, 4, 5].map((value) => (
                <option key={value} value={value}>
                  {value} misses
                </option>
              ))}
            </Select>
          </Row>
        </Section>

        <Section title="Appearance" description="Built for long days in front of the screen." icon={<Palette size={16} />}>
          <Row label="Theme">
            <Segmented
              value={settings.theme}
              onChange={(value) => void update({ theme: value })}
              options={[
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
                { value: 'system', label: 'System' }
              ]}
            />
          </Row>
          <Row label="Time format" hint="Applies to every timestamp and report.">
            <Segmented
              value={settings.timeFormat}
              onChange={(value) => void update({ timeFormat: value })}
              options={[
                { value: '12h', label: '12-hour' },
                { value: '24h', label: '24-hour' }
              ]}
            />
          </Row>
          <Row label="Week starts on">
            <Segmented
              value={settings.weekStartsOn}
              onChange={(value) => void update({ weekStartsOn: value })}
              options={[
                { value: 1, label: 'Monday' },
                { value: 0, label: 'Sunday' }
              ]}
            />
          </Row>
        </Section>

        <Section title="Alarm" description="Sound and behaviour when an activity reminder is due." icon={<Bell size={16} />}>
          <Row label="Alarm sound">
            <div className="flex items-center gap-2">
              <Select
                value={settings.alarmSound}
                disabled={busy}
                onChange={(event) => void update({ alarmSound: event.target.value })}
                className="w-[132px]"
              >
                {ALARM_SOUNDS.map((sound) => (
                  <option key={sound.id} value={sound.id}>
                    {sound.label}
                  </option>
                ))}
              </Select>
              <Button
                variant="secondary"
                size="sm"
                onClick={async () => {
                  try {
                    await unwrap(window.worklog.testAlarm())
                  } catch (error) {
                    toast.error(errorMessage(error))
                  }
                }}
              >
                <Volume2 size={14} /> Test
              </Button>
            </div>
          </Row>
          <Row label="Volume" hint={`${volumeDraft}%`}>
            <input
              type="range"
              min={0}
              max={100}
              value={volumeDraft}
              disabled={busy}
              onChange={(event) => setVolumeDraft(Number(event.target.value))}
              onPointerUp={() => void update({ alarmVolume: volumeDraft })}
              onKeyUp={() => void update({ alarmVolume: volumeDraft })}
              className="w-[150px]"
            />
          </Row>
          <Row label="Stop sound after" hint="The alarm window stays until acknowledged.">
            <Select
              value={String(settings.alarmMaxRingMinutes)}
              disabled={busy}
              onChange={(event) => void update({ alarmMaxRingMinutes: Number(event.target.value) })}
              className="w-[132px]"
            >
              <option value="1">1 minute</option>
              <option value="3">3 minutes</option>
              <option value="5">5 minutes</option>
              <option value="10">10 minutes</option>
              <option value="0">Until stopped</option>
            </Select>
          </Row>
        </Section>

        <Section
          title="Windows behaviour"
          description="WorkLog is designed to keep running quietly in the tray."
          icon={<MonitorCog size={16} />}
        >
          <Switch
            checked={settings.launchAtStartup}
            onChange={(value) => void update({ launchAtStartup: value }, value ? 'Will start with Windows.' : 'Windows startup disabled.')}
            label="Launch WorkLog when Windows starts"
            description="Starts hidden in the tray. Applies to installed builds."
          />
          <Switch
            checked={settings.closeToTray}
            onChange={(value) => void update({ closeToTray: value })}
            label="Closing the window keeps tracking"
            description="Minimise to the system tray instead of quitting."
          />
          <Switch
            checked={settings.startMinimized}
            onChange={(value) => void update({ startMinimized: value })}
            label="Start minimised on automatic launch"
            description="No window at login; the tray icon is always available."
          />
        </Section>
      </div>

      <Section
        title="Data & backup"
        description="Everything lives in a single SQLite file on this computer. Backups are plain database copies."
        icon={<Database size={16} />}
      >
        <div className="flex flex-wrap items-center gap-2 py-3">
          <Button variant="primary" onClick={() => void createBackup()} loading={busy}>
            <HardDriveDownload size={15} /> Back up now
          </Button>
          <Button variant="secondary" onClick={() => void restore()} disabled={busy}>
            <Upload size={15} /> Restore database
          </Button>
          <Button variant="ghost" onClick={() => void exportJson()} disabled={busy}>
            <Download size={15} /> Export all data (JSON)
          </Button>
        </div>

        <div className="border-t border-border py-3">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-[12px] font-medium">Recent backups</div>
            <span className="text-[10.5px] text-faint">{backups.length} files</span>
          </div>
          {backups.length ? (
            <div className="max-h-[170px] space-y-1 overflow-y-auto pr-1">
              {backups.slice(0, 12).map((file) => (
                <div key={file.path} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-[11.5px] hover:bg-surface-2">
                  <span className="truncate text-muted">{file.name}</span>
                  <span className="ml-3 shrink-0 tabular-nums text-faint">
                    {(file.sizeBytes / 1024).toFixed(0)} KB · {DateTime.fromMillis(file.modifiedAt).toFormat('d LLL, HH:mm')}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11.5px] text-muted">No backups yet. WorkLog also saves one automatically before every schema upgrade.</p>
          )}
        </div>

        <div className="border-t border-border py-3">
          <div className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
            <ShieldCheck size={13} className="mt-0.5 shrink-0 text-success" />
            Restoring validates the file, keeps a safety copy of the current database, and restarts the app. Data is never
            overwritten silently.
          </div>
        </div>
      </Section>

      <div className="flex items-center justify-between rounded-xl border border-border bg-surface-2 px-4 py-3 text-[11px] text-muted">
        <span>WorkLog {snapshot?.version} · offline · no account, no telemetry</span>
        {busy ? (
          <span className="inline-flex items-center gap-1.5 text-faint">
            <Loader2 size={12} className="animate-spin" /> Saving…
          </span>
        ) : (
          <span className={cn('inline-flex items-center gap-1.5 text-success')}>All changes saved locally</span>
        )}
      </div>
    </div>
  )
}
