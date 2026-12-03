import type {
  AlarmWindowState,
  BackupFile,
  DayReport,
  ExportResult,
  IpcResult,
  MonthReport,
  SearchResult,
  SettingsDTO,
  Snapshot,
  WeekReport
} from './types'

export interface CheckInRequest {
  expectedMinutes: number
  intervalMinutes: number
}

export interface ReconcileRequest {
  mode: 'describe' | 'away' | 'perSlot'
  description?: string
  entries?: { activityId: number; description: string }[]
}

export interface ActivityQuery {
  from?: string
  to?: string
  limit?: number
}

export interface SearchQuery extends ActivityQuery {
  text?: string
}

export interface ExportQuery {
  from: string
  to: string
  label?: string
}

export type SettingsPatch = Partial<SettingsDTO>

export interface WorklogApi {
  state(): Promise<IpcResult<Snapshot>>
  checkIn(input: CheckInRequest): Promise<IpcResult<Snapshot>>
  checkOut(): Promise<IpcResult<Snapshot>>
  startBreak(description?: string): Promise<IpcResult<Snapshot>>
  resume(): Promise<IpcResult<Snapshot>>
  updateInterval(minutes: number): Promise<IpcResult<Snapshot>>
  acknowledge(reminderId: number): Promise<IpcResult<Snapshot>>
  saveActivity(id: number, description: string): Promise<IpcResult<Snapshot>>
  editActivity(id: number, description: string): Promise<IpcResult<Snapshot>>
  testAlarm(): Promise<IpcResult<null>>
  reconcile(input: ReconcileRequest): Promise<IpcResult<Snapshot>>
  continueReview(): Promise<IpcResult<Snapshot>>
  updateSettings(patch: SettingsPatch): Promise<IpcResult<Snapshot>>
  daily(date: string): Promise<IpcResult<DayReport>>
  week(date: string): Promise<IpcResult<WeekReport>>
  month(month: string): Promise<IpcResult<MonthReport>>
  activities(query: ActivityQuery): Promise<IpcResult<SearchResult[]>>
  searchActivities(query: SearchQuery): Promise<IpcResult<SearchResult[]>>
  exportExcel(query: ExportQuery): Promise<IpcResult<ExportResult | null>>
  exportWord(query: ExportQuery): Promise<IpcResult<ExportResult | null>>
  exportJson(): Promise<IpcResult<ExportResult | null>>
  createBackup(): Promise<IpcResult<BackupFile | null>>
  restoreBackup(): Promise<IpcResult<{ restored: boolean } | null>>
  listBackups(): Promise<IpcResult<BackupFile[]>>
  alarmState(): Promise<IpcResult<AlarmWindowState>>
  closeAlarm(): Promise<IpcResult<null>>
  openDashboard(): Promise<IpcResult<null>>
  onState(callback: (snapshot: Snapshot) => void): () => void
  onAlarm(callback: (payload: unknown) => void): () => void
  onAlarmRefresh(callback: () => void): () => void
  onNavigate(callback: (page: string) => void): () => void
  onAudioPlay(callback: (payload: { sound: string; volume: number; maxMinutes: number }) => void): () => void
  onAudioStop(callback: () => void): () => void
}
