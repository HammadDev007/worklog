import {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  dialog,
  nativeImage,
  powerMonitor
} from 'electron'
import { dirname, join } from 'node:path'
import trayIconPath from './assets/tray.png?asset'
import { APP_ID, TICK_INTERVAL_MS, TOAST_CLSID } from '../shared/constants'
import { formatDuration, formatTime } from '../shared/domain/time'
import type { EngineEvent } from '../shared/types'
import { openDatabase, type Db } from './db/connection'
import { Engine, systemClock } from './services/engine'
import { ReportService } from './services/report-service'
import { ExportService } from './services/export-service'
import { BackupService } from './services/backup-service'
import { AlarmController } from './alarm'
import { Logger } from './logger'
import { registerIpc } from './ipc'

app.setAppUserModelId(APP_ID)
try {
  // Available on Windows; keeps Action Center activation tied to one identity.
  ;(app as unknown as { setToastActivatorCLSID?: (id: string) => void }).setToastActivatorCLSID?.(TOAST_CLSID)
} catch {
  /* older Electron builds */
}

const autostart = process.argv.includes('--autostart')
const hasLock = app.requestSingleInstanceLock()

let dashboardWindow: BrowserWindow | null = null
let tray: Tray | null = null
let engine: Engine
let reports: ReportService
let exportsService: ExportService
let backups: BackupService
let alarm: AlarmController
let logger: Logger
let conn: Db
let ticker: NodeJS.Timeout | null = null
let quitting = false
let lastTrayStatus = ''

if (!hasLock) {
  app.quit()
} else {
  app.on('second-instance', () => showDashboard())
  app.whenReady().then(start).catch((error) => {
    dialog.showErrorBox('WorkLog failed to start', error instanceof Error ? error.message : String(error))
    app.quit()
  })
}

function preloadPath(): string {
  return join(__dirname, '../preload/index.js')
}

function rendererDir(): string {
  return join(__dirname, '../renderer')
}

function devUrl(): string | null {
  return process.env['ELECTRON_RENDERER_URL'] ?? null
}

async function start(): Promise<void> {
  Menu.setApplicationMenu(null)

  const userData = app.getPath('userData')
  logger = new Logger(join(userData, 'logs'))
  logger.info('starting', { version: app.getVersion(), autostart })

  const dbPath = process.env.WORKLOG_DB_PATH || join(userData, 'worklog.db')
  const backupDir = process.env.WORKLOG_DB_PATH ? join(dirname(dbPath), 'backups') : join(userData, 'backups')
  conn = openDatabase({ file: dbPath, backupDir })
  if (conn.migration.backupPath) logger.info('pre-migration backup', conn.migration.backupPath)

  engine = new Engine(conn, systemClock, app.getVersion())
  reports = new ReportService(engine.repo, systemClock)
  exportsService = new ExportService(reports, conn, app.getVersion())
  backups = new BackupService(conn, dbPath, backupDir)

  alarm = new AlarmController({
    preload: preloadPath(),
    rendererUrl: devUrl(),
    rendererDir: rendererDir(),
    onOpenDashboard: () => showDashboard(),
    onAcknowledged: () => undefined,
    isQuitting: () => quitting
  })
  alarm.setAppUserModelId()
  alarm.ensureAudio()

  engine.onEvent(handleEngineEvent)
  engine.init()

  createDashboard()
  createTray()
  registerIpc({
    engine,
    reports,
    exports: exportsService,
    backups,
    alarm,
    logger,
    dashboard: () => dashboardWindow,
    showDashboard,
    applyLoginItem,
    relaunch: () => {
      app.relaunch()
      app.exit(0)
    }
  })

  registerPowerEvents()
  startTicker()

  if (engine.settings().launchAtStartup) applyLoginItem(true)

  if (autostart) {
    const snapshot = engine.snapshot()
    if (!snapshot.session) {
      notify('WorkLog is running', 'Open WorkLog from the system tray to check in.')
    }
  }

  if (!autostart && !engine.settings().startMinimized) {
    dashboardWindow?.once('ready-to-show', () => {
      dashboardWindow?.show()
    })
  }

  app.on('window-all-closed', () => {
    /* Resident in the tray by design. */
  })
  app.on('before-quit', () => {
    quitting = true
    try {
      alarm.destroy()
    } catch {
      /* windows already gone */
    }
  })
  app.on('will-quit', () => {
    if (ticker) clearInterval(ticker)
    try {
      engine.shutdown()
    } catch {
      /* connection may already be closed by a restore */
    }
    try {
      conn.sqlite.close()
    } catch {
      /* already closed */
    }
  })
}

function loadWindow(win: BrowserWindow, page: 'index.html' | 'alarm.html' | 'audio.html'): void {
  const url = devUrl()
  if (url) {
    void win.loadURL(page === 'index.html' ? url : `${url}/${page}`)
  } else {
    void win.loadFile(join(rendererDir(), page))
  }
}

function createDashboard(): void {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) return
  const win = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 1040,
    minHeight: 700,
    show: false,
    backgroundColor: '#f6f7fb',
    title: 'WorkLog',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true
    }
  })
  win.removeMenu()
  win.on('close', (event) => {
    if (!quitting && engine.settings().closeToTray) {
      event.preventDefault()
      win.hide()
    }
  })
  win.on('closed', () => {
    dashboardWindow = null
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault()
  })
  loadWindow(win, 'index.html')
  dashboardWindow = win
}

function showDashboard(): void {
  if (!dashboardWindow || dashboardWindow.isDestroyed()) createDashboard()
  if (!dashboardWindow) return
  if (dashboardWindow.isMinimized()) dashboardWindow.restore()
  dashboardWindow.show()
  dashboardWindow.focus()
}

function trayStatus(): string {
  const snapshot = engine.snapshot()
  const session = snapshot.session
  if (!session) return 'Not checked in'
  if (session.status === 'completed') return `Checked out · ${formatDuration(session.netMs)}`
  if (session.pauseReason === 'stale') return 'Needs review'
  if (session.onBreak) {
    return `On break · since ${formatTime(session.openBreak?.startedAt ?? snapshot.now, snapshot.settings.timeFormat)}`
  }
  if (session.pauseReason === 'reconciling') return 'Unaccounted time to review'
  return `Working · ${formatDuration(session.netMs)}`
}

function createTray(): void {
  const image = nativeImage.createFromPath(trayIconPath)
  tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image.resize({ width: 16, height: 16 }))
  tray.setToolTip('WorkLog')
  tray.on('click', () => showDashboard())
  refreshTray(true)
}

function refreshTray(force = false): void {
  if (!tray) return
  const status = trayStatus()
  if (!force && status === lastTrayStatus) return
  lastTrayStatus = status
  const snapshot = engine.snapshot()
  const session = snapshot.session
  const active = session?.status === 'active'
  const onBreak = session?.onBreak === true
  const paused = session?.pauseReason === 'stale' || session?.pauseReason === 'reconciling'

  tray.setToolTip(`WorkLog — ${status}`)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: status, enabled: false },
      { type: 'separator' },
      { label: 'Open Dashboard', click: () => showDashboard() },
      {
        label: onBreak ? 'Resume Work' : 'Start Break',
        enabled: active && !paused,
        click: () => {
          try {
            if (onBreak) engine.resume()
            else engine.startBreak()
            pushState()
            refreshTray(true)
          } catch (error) {
            showError(error)
          }
        }
      },
      {
        label: 'Check Out',
        enabled: active === true,
        click: () => {
          void confirmCheckoutFromTray()
        }
      },
      { type: 'separator' },
      { label: 'Quit WorkLog', click: () => void quitApp() }
    ])
  )
}

async function confirmCheckoutFromTray(): Promise<void> {
  const snapshot = engine.snapshot()
  if (!snapshot.session || snapshot.session.status !== 'active') return
  if (snapshot.pending.length) {
    showDashboard()
    return
  }
  const result = await dialog.showMessageBox({
    type: 'question',
    title: 'Check out',
    message: 'End this work session?',
    detail: `Worked ${formatDuration(snapshot.session.netMs)} net. You can check in again later.`,
    buttons: ['Cancel', 'Check Out'],
    defaultId: 0,
    cancelId: 0
  })
  if (result.response !== 1) return
  try {
    engine.checkOut()
    pushState()
    refreshTray(true)
  } catch (error) {
    showError(error)
  }
}

function pushState(): void {
  if (!dashboardWindow || dashboardWindow.isDestroyed()) return
  dashboardWindow.webContents.send('state:changed', engine.snapshot())
}

function startTicker(): void {
  ticker = setInterval(() => {
    try {
      engine.tick()
      refreshTray()
    } catch (error) {
      logger.error('tick failed', error instanceof Error ? error.message : error)
    }
  }, TICK_INTERVAL_MS)
}

function registerPowerEvents(): void {
  powerMonitor.on('suspend', () => {
    try {
      engine.repo.logEvent('suspend', Date.now())
    } catch {
      /* best effort */
    }
  })
  const wake = (): void => {
    try {
      engine.repo.logEvent('resume', Date.now())
      engine.tick()
      pushState()
      refreshTray(true)
    } catch (error) {
      logger.error('wake failed', error instanceof Error ? error.message : error)
    }
  }
  powerMonitor.on('resume', wake)
  powerMonitor.on('unlock-screen', wake)
}

function handleEngineEvent(event: EngineEvent): void {
  try {
    switch (event.type) {
      case 'fired':
        alarm.ring(event.payload, engine.settings())
        break
      case 'alarm_stop':
        alarm.stopSound()
        break
      case 'auto_saved':
        alarm.refresh()
        break
      case 'frozen':
        notify(
          'WorkLog paused reminders',
          'Repeated activity entries were missed. Open WorkLog to review the session or check out.'
        )
        break
      case 'target_reached':
        notify('Planned working hours complete', 'Your target is reached. Keep working, or check out when you are ready.')
        break
      case 'review_needed':
        notify('Unaccounted time found', 'Some reminder intervals were missed while the computer was unavailable.')
        break
      case 'notify':
        notify(event.title, event.body)
        break
      default:
        break
    }
  } catch (error) {
    logger.error('event handling failed', error instanceof Error ? error.message : error)
  }
  pushState()
  refreshTray()
}

function notify(title: string, body: string): void {
  if (!Notification.isSupported()) return
  const notification = new Notification({ title, body, silent: true })
  notification.on('click', () => showDashboard())
  notification.show()
}

function applyLoginItem(enabled: boolean): void {
  if (!app.isPackaged) return
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: ['--autostart']
    })
  } catch (error) {
    logger.error('login item update failed', error instanceof Error ? error.message : error)
  }
}

function showError(error: unknown): void {
  dialog.showErrorBox('WorkLog', error instanceof Error ? error.message : String(error))
}

async function quitApp(): Promise<void> {
  if (quitting) return
  const snapshot = engine.snapshot()
  if (snapshot.session?.status === 'active') {
    const result = await dialog.showMessageBox({
      type: 'question',
      title: 'WorkLog is still tracking',
      message: 'Your work session is still active.',
      detail:
        'Quitting does not check you out. The session and its reminders will be restored the next time WorkLog starts.',
      buttons: ['Keep working', 'Quit WorkLog'],
      defaultId: 0,
      cancelId: 0
    })
    if (result.response !== 1) {
      showDashboard()
      return
    }
  }
  quitting = true
  alarm.destroy()
  app.quit()
}
