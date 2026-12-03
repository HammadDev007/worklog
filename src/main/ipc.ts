import { app, dialog, ipcMain, type BrowserWindow, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { join } from 'node:path'
import { z, ZodError, type ZodTypeAny } from 'zod'
import {
  activityEditInput,
  activitySaveInput,
  activitiesInput,
  backupRestoreInput,
  checkInInput,
  dayInput,
  exportInput,
  intervalInput,
  monthInput,
  reconcileInput,
  searchInput,
  settingsInput,
  weekInput
} from '../shared/contracts'
import type { AlarmWindowState, Snapshot } from '../shared/types'
import type { AlarmController } from './alarm'
import { EngineError, type Engine } from './services/engine'
import type { ReportService } from './services/report-service'
import { defaultExportName, type ExportService } from './services/export-service'
import type { BackupService } from './services/backup-service'
import type { Logger } from './logger'

export interface IpcDeps {
  engine: Engine
  reports: ReportService
  exports: ExportService
  backups: BackupService
  alarm: AlarmController
  logger: Logger
  dashboard: () => BrowserWindow | null
  showDashboard: () => void
  applyLoginItem: (enabled: boolean) => void
  relaunch: () => void
}

type Handler = (input: unknown) => unknown | Promise<unknown>

interface Route {
  schema?: ZodTypeAny
  handler: Handler
}

function saveDialog(deps: IpcDeps, options: SaveDialogOptions): Promise<Electron.SaveDialogReturnValue> {
  const win = deps.dashboard()
  return win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options)
}

function openDialog(deps: IpcDeps, options: OpenDialogOptions): Promise<Electron.OpenDialogReturnValue> {
  const win = deps.dashboard()
  return win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options)
}

export function snapshotOf(deps: IpcDeps): Snapshot {
  return deps.engine.snapshot()
}

export function broadcast(deps: IpcDeps): void {
  const snapshot = deps.engine.snapshot()
  const win = deps.dashboard()
  if (win && !win.isDestroyed()) win.webContents.send('state:changed', snapshot)
}

export function registerIpc(deps: IpcDeps): void {
  const empty = z.object({}).optional()

  const routes: Record<string, Route> = {
    'app:getState': { schema: empty, handler: () => deps.engine.snapshot() },
    'app:openDashboard': {
      schema: empty,
      handler: () => {
        deps.showDashboard()
        return null
      }
    },
    'session:checkIn': {
      schema: checkInInput,
      handler: (input) => {
        deps.engine.checkIn(input as { expectedMinutes: number; intervalMinutes: number })
        return deps.engine.snapshot()
      }
    },
    'session:checkOut': {
      schema: empty,
      handler: () => {
        deps.engine.checkOut()
        deps.alarm.hide()
        return deps.engine.snapshot()
      }
    },
    'session:startBreak': {
      schema: z.object({ description: z.string().trim().max(500).optional() }),
      handler: (input) => {
        const payload = input as { description?: string }
        deps.engine.startBreak(payload.description)
        deps.alarm.hide()
        return deps.engine.snapshot()
      }
    },
    'session:resume': {
      schema: empty,
      handler: () => {
        deps.engine.resume()
        return deps.engine.snapshot()
      }
    },
    'session:updateInterval': {
      schema: intervalInput,
      handler: (input) => {
        deps.engine.updateInterval((input as { minutes: number }).minutes)
        return deps.engine.snapshot()
      }
    },
    'reminder:acknowledge': {
      schema: z.object({ id: z.number().int().positive() }),
      handler: (input) => {
        deps.engine.acknowledge((input as { id: number }).id)
        deps.alarm.refresh()
        return deps.engine.snapshot()
      }
    },
    'reminder:testAlarm': {
      schema: empty,
      handler: () => {
        deps.alarm.preview(deps.engine.settings())
        return null
      }
    },
    'activity:save': {
      schema: activitySaveInput,
      handler: (input) => {
        const payload = input as { id: number; description: string }
        deps.engine.saveActivity(payload.id, payload.description)
        return deps.engine.snapshot()
      }
    },
    'activity:edit': {
      schema: activityEditInput,
      handler: (input) => {
        const payload = input as { id: number; description: string }
        deps.engine.editActivity(payload.id, payload.description)
        return deps.engine.snapshot()
      }
    },
    'activity:list': {
      schema: activitiesInput,
      handler: (input) => {
        const query = input as { from?: string; to?: string; limit?: number }
        return deps.reports.search({ from: query.from, to: query.to, limit: query.limit })
      }
    },
    'activity:search': {
      schema: searchInput,
      handler: (input) => {
        const query = input as { text?: string; from?: string; to?: string; limit?: number }
        return deps.reports.search(query)
      }
    },
    'review:reconcile': {
      schema: reconcileInput,
      handler: (input) => {
        deps.engine.reconcile(
          input as { mode: 'describe' | 'away' | 'perSlot'; description?: string; entries?: { activityId: number; description: string }[] }
        )
        return deps.engine.snapshot()
      }
    },
    'review:continue': {
      schema: empty,
      handler: () => {
        deps.engine.continueAfterReview()
        return deps.engine.snapshot()
      }
    },
    'settings:update': {
      schema: settingsInput,
      handler: (input) => {
        const patch = input as Record<string, unknown>
        const before = deps.engine.settings()
        const updated = deps.engine.repo.updateSettings(patch)
        if (patch.launchAtStartup !== undefined && updated.launchAtStartup !== before.launchAtStartup) {
          deps.applyLoginItem(updated.launchAtStartup)
        }
        deps.engine.repo.logEvent('settings_updated', Date.now(), undefined, JSON.stringify(Object.keys(patch)))
        return deps.engine.snapshot()
      }
    },
    'reports:daily': {
      schema: dayInput,
      handler: (input) => deps.reports.day((input as { date: string }).date)
    },
    'reports:week': {
      schema: weekInput,
      handler: (input) => deps.reports.week((input as { date: string }).date)
    },
    'reports:month': {
      schema: monthInput,
      handler: (input) => deps.reports.month((input as { month: string }).month)
    },
    'export:excel': {
      schema: exportInput,
      handler: async (input) => {
        const query = input as { from: string; to: string; label?: string }
        const result = await saveDialog(deps, {
          title: 'Export Excel report',
          defaultPath: join(app.getPath('documents'), defaultExportName(query.from, query.to, 'xlsx')),
          filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }]
        })
        if (result.canceled || !result.filePath) return null
        const bundle = deps.exports.bundle(query.from, query.to, query.label)
        const exported = await deps.exports.exportExcel(result.filePath, bundle)
        deps.logger.info('excel exported', exported)
        return exported
      }
    },
    'export:word': {
      schema: exportInput,
      handler: async (input) => {
        const query = input as { from: string; to: string; label?: string }
        const result = await saveDialog(deps, {
          title: 'Export Word report',
          defaultPath: join(app.getPath('documents'), defaultExportName(query.from, query.to, 'docx')),
          filters: [{ name: 'Word document', extensions: ['docx'] }]
        })
        if (result.canceled || !result.filePath) return null
        const bundle = deps.exports.bundle(query.from, query.to, query.label)
        const exported = await deps.exports.exportWord(result.filePath, bundle)
        deps.logger.info('word exported', exported)
        return exported
      }
    },
    'export:json': {
      schema: empty,
      handler: async () => {
        const stamp = new Date().toISOString().slice(0, 10)
        const result = await saveDialog(deps, {
          title: 'Export all activity data',
          defaultPath: join(app.getPath('documents'), `worklog-data-${stamp}.json`),
          filters: [{ name: 'JSON', extensions: ['json'] }]
        })
        if (result.canceled || !result.filePath) return null
        return deps.exports.exportJson(result.filePath)
      }
    },
    'backup:create': {
      schema: empty,
      handler: async () => {
        const result = await saveDialog(deps, {
          title: 'Save database backup',
          defaultPath: deps.backups.defaultPath(),
          filters: [{ name: 'WorkLog database', extensions: ['db'] }]
        })
        if (result.canceled || !result.filePath) return null
        const file = await deps.backups.create(result.filePath)
        deps.engine.repo.logEvent('backup_created', Date.now(), undefined, file.path)
        return file
      }
    },
    'backup:restore': {
      schema: empty,
      handler: async () => {
        const picked = await openDialog(deps, {
          title: 'Restore WorkLog database',
          properties: ['openFile'],
          filters: [{ name: 'WorkLog database', extensions: ['db'] }]
        })
        if (picked.canceled || !picked.filePaths[0]) return null
        const path = picked.filePaths[0]
        const validation = deps.backups.validate(path)
        if (!validation.ok) throw new EngineError('INVALID_BACKUP', validation.error ?? 'Invalid backup file.')

        const options = {
          type: 'warning' as const,
          title: 'Restore database',
          message: 'Replace all current WorkLog data?',
          detail: `Backup: ${path}\nSessions: ${validation.sessions ?? 0} · Activities: ${validation.activities ?? 0}\n\nA safety copy of the current database is kept. WorkLog will restart.`,
          buttons: ['Cancel', 'Restore and restart'],
          defaultId: 0,
          cancelId: 0
        }
        const win = deps.dashboard()
        const confirm = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
        if (confirm.response !== 1) return { restored: false }

        const { safetyCopy } = deps.backups.prepareRestore(path)
        deps.logger.warn('database restored', { path, safetyCopy })
        deps.relaunch()
        return { restored: true }
      }
    },
    'backup:list': { schema: empty, handler: () => deps.backups.list() },
    'alarm:getState': {
      schema: empty,
      handler: (): AlarmWindowState => {
        const snapshot = deps.engine.snapshot()
        const payload = deps.alarm.current
        const pending = payload ? deps.engine.pendingEntry(payload.activityId) : null
        return {
          payload,
          settings: snapshot.settings,
          pending: snapshot.pending,
          activity: pending?.activity ?? null,
          ringing: Boolean(payload && snapshot.ringing && snapshot.ringing.reminderId === payload.reminderId)
        }
      }
    },
    'alarm:close': {
      schema: empty,
      handler: () => {
        deps.alarm.hide()
        return null
      }
    }
  }

  ipcMain.handle('worklog:invoke', async (_event, channel: unknown, payload: unknown) => {
    if (typeof channel !== 'string' || !(channel in routes)) {
      return { ok: false, error: { code: 'UNKNOWN_COMMAND', message: 'Unknown command.' } }
    }
    const route = routes[channel]
    try {
      const input = route.schema ? route.schema.parse(payload ?? {}) : payload
      const data = await route.handler(input)
      return { ok: true, data }
    } catch (error) {
      if (error instanceof ZodError) {
        return {
          ok: false,
          error: { code: 'VALIDATION', message: error.issues[0]?.message ?? 'Invalid input.' }
        }
      }
      if (error instanceof EngineError) {
        return { ok: false, error: { code: error.code, message: error.message } }
      }
      deps.logger.error(`ipc ${channel} failed`, error instanceof Error ? error.message : error)
      return {
        ok: false,
        error: {
          code: 'INTERNAL',
          message: error instanceof Error ? error.message : 'Unexpected error.'
        }
      }
    }
  })
}

// Kept for type completeness when this module is imported in tests.
export type { BackupService }
export const _backupRestoreInput = backupRestoreInput
