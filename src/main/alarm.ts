import { BrowserWindow, Notification, app, screen } from 'electron'
import { join } from 'node:path'
import type { AlarmPayload, PendingEntry, SettingsDTO } from '../shared/types'

export interface AlarmControllerOptions {
  preload: string
  rendererUrl: string | null
  rendererDir: string
  onOpenDashboard: () => void
  onAcknowledged: (reminderId: number) => void
  isQuitting: () => boolean
}

export class AlarmController {
  private alarmWindow: BrowserWindow | null = null
  private audioWindow: BrowserWindow | null = null
  private payload: AlarmPayload | null = null
  private ringTimer: NodeJS.Timeout | null = null

  constructor(private readonly options: AlarmControllerOptions) {}

  get current(): AlarmPayload | null {
    return this.payload
  }

  ensureAudio(): void {
    if (this.audioWindow && !this.audioWindow.isDestroyed()) return
    this.audioWindow = new BrowserWindow({
      show: false,
      width: 200,
      height: 120,
      webPreferences: {
        preload: this.options.preload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required'
      }
    })
    this.audioWindow.on('closed', () => {
      this.audioWindow = null
    })
    this.load(this.audioWindow, 'audio.html')
  }

  private load(win: BrowserWindow, page: string): void {
    const devUrl = this.options.rendererUrl
    if (devUrl) void win.loadURL(`${devUrl}/${page}`)
    else void win.loadFile(join(this.options.rendererDir, page))
  }

  private ensureAlarmWindow(): BrowserWindow {
    if (this.alarmWindow && !this.alarmWindow.isDestroyed()) return this.alarmWindow
    const display = screen.getPrimaryDisplay()
    const width = 440
    const height = 580
    const win = new BrowserWindow({
      width,
      height,
      x: Math.round(display.workArea.x + display.workArea.width - width - 28),
      y: Math.round(display.workArea.y + display.workArea.height - height - 28),
      frame: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      show: false,
      alwaysOnTop: true,
      backgroundColor: '#0b1020',
      webPreferences: {
        preload: this.options.preload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    win.on('close', (event) => {
      if (this.options.isQuitting()) return
      event.preventDefault()
      win.hide()
    })
    win.on('closed', () => {
      this.alarmWindow = null
    })
    this.load(win, 'alarm.html')
    this.alarmWindow = win
    return win
  }

  ring(payload: AlarmPayload, settings: SettingsDTO): void {
    this.payload = payload
    const win = this.ensureAlarmWindow()
    const send = (): void => {
      win.webContents.send('alarm:ring', payload)
      win.show()
      win.moveTop()
      win.focus()
      win.flashFrame(true)
    }
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send)
    else send()

    this.playSound(settings)
    this.notify(payload, settings)

    if (this.ringTimer) clearTimeout(this.ringTimer)
    if (settings.alarmMaxRingMinutes > 0) {
      this.ringTimer = setTimeout(() => this.stopSound(), settings.alarmMaxRingMinutes * 60_000)
    }
  }

  private notify(payload: AlarmPayload, settings: SettingsDTO): void {
    if (!Notification.isSupported()) return
    const notification = new Notification({
      title: 'WorkLog · activity check-in',
      body: 'What have you been working on? Open WorkLog to stop the alarm and log it.',
      silent: true
    })
    notification.on('click', () => {
      this.options.onOpenDashboard()
      const win = this.ensureAlarmWindow()
      win.show()
      win.focus()
    })
    void settings
    notification.show()
    void payload
  }

  playSound(settings: SettingsDTO): void {
    this.ensureAudio()
    const send = (): void => {
      this.audioWindow?.webContents.send('audio:play', {
        sound: settings.alarmSound,
        volume: settings.alarmVolume,
        maxMinutes: settings.alarmMaxRingMinutes
      })
    }
    if (this.audioWindow?.webContents.isLoading()) {
      this.audioWindow.webContents.once('did-finish-load', send)
    } else {
      send()
    }
  }

  preview(settings: SettingsDTO, seconds = 4): void {
    this.playSound(settings)
    setTimeout(() => this.stopSound(), seconds * 1000)
  }

  stopSound(): void {
    if (this.audioWindow && !this.audioWindow.isDestroyed()) {
      this.audioWindow.webContents.send('audio:stop')
    }
    if (this.ringTimer) {
      clearTimeout(this.ringTimer)
      this.ringTimer = null
    }
  }

  hide(): void {
    this.stopSound()
    if (this.alarmWindow && !this.alarmWindow.isDestroyed()) {
      this.alarmWindow.flashFrame(false)
      this.alarmWindow.hide()
    }
    this.payload = null
  }

  refresh(): void {
    if (this.alarmWindow && !this.alarmWindow.isDestroyed()) {
      this.alarmWindow.flashFrame(false)
      this.alarmWindow.webContents.send('alarm:refresh')
    }
  }

  sendPending(pending: PendingEntry[]): void {
    this.alarmWindow?.webContents.send('alarm:pending', pending)
  }

  destroy(): void {
    this.stopSound()
    if (this.alarmWindow && !this.alarmWindow.isDestroyed()) this.alarmWindow.destroy()
    if (this.audioWindow && !this.audioWindow.isDestroyed()) this.audioWindow.destroy()
    this.alarmWindow = null
    this.audioWindow = null
  }

  setAppUserModelId(): void {
    app.setAppUserModelId('com.worklog.app')
  }
}
