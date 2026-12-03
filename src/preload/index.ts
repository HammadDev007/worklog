import { contextBridge, ipcRenderer } from 'electron'
import type { IpcResult } from '../shared/types'
import type { WorklogApi } from '../shared/api'

function invoke<T>(command: string, payload?: unknown): Promise<IpcResult<T>> {
  return ipcRenderer.invoke('worklog:invoke', command, payload) as Promise<IpcResult<T>>
}

function subscribe<T>(channel: string, callback: (data: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, data: T): void => callback(data)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: WorklogApi = {
  state: () => invoke('app:getState'),
  checkIn: (input) => invoke('session:checkIn', input),
  checkOut: () => invoke('session:checkOut'),
  startBreak: (description) => invoke('session:startBreak', { description }),
  resume: () => invoke('session:resume'),
  updateInterval: (minutes) => invoke('session:updateInterval', { minutes }),
  acknowledge: (reminderId) => invoke('reminder:acknowledge', { id: reminderId }),
  saveActivity: (id, description) => invoke('activity:save', { id, description }),
  editActivity: (id, description) => invoke('activity:edit', { id, description }),
  testAlarm: () => invoke('reminder:testAlarm'),
  reconcile: (input) => invoke('review:reconcile', input),
  continueReview: () => invoke('review:continue'),
  updateSettings: (patch) => invoke('settings:update', patch),
  daily: (date) => invoke('reports:daily', { date }),
  week: (date) => invoke('reports:week', { date }),
  month: (month) => invoke('reports:month', { month }),
  activities: (query) => invoke('activity:list', query),
  searchActivities: (query) => invoke('activity:search', query),
  exportExcel: (query) => invoke('export:excel', query),
  exportWord: (query) => invoke('export:word', query),
  exportJson: () => invoke('export:json'),
  createBackup: () => invoke('backup:create'),
  restoreBackup: () => invoke('backup:restore'),
  listBackups: () => invoke('backup:list'),
  alarmState: () => invoke('alarm:getState'),
  closeAlarm: () => invoke('alarm:close'),
  openDashboard: () => invoke('app:openDashboard'),
  onState: (callback) => subscribe('state:changed', callback),
  onAlarm: (callback) => subscribe('alarm:ring', callback),
  onAlarmRefresh: (callback) => subscribe('alarm:refresh', () => callback()),
  onNavigate: (callback) => subscribe('app:navigate', callback),
  onAudioPlay: (callback) => subscribe('audio:play', callback),
  onAudioStop: (callback) => subscribe('audio:stop', () => callback())
}

contextBridge.exposeInMainWorld('worklog', api)
