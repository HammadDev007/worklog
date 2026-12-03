export const APP_ID = 'com.worklog.app'
export const TOAST_CLSID = '{B6A1D0D2-6C7E-4D63-9F1A-3F2C8E7A51B4}'

export const DURATION_PRESETS = [240, 300, 360] as const
export const INTERVAL_PRESETS = [15, 30, 45, 60] as const

export const MINUTE = 60_000
export const HOUR = 3_600_000

export const AUTO_SAVE_GRACE_MS = 10 * MINUTE
export const FIRE_GRACE_MS = 90_000
export const WAKE_GAP_MS = 90_000
export const HEARTBEAT_INTERVAL_MS = 30_000
export const TICK_INTERVAL_MS = 5_000
export const CLOCK_DRIFT_MS = 5_000
export const RECONCILE_MAX_SLOTS = 96

export const AUTO_SAVE_TEXT = 'No activity reported'

export const ALARM_SOUNDS = [
  { id: 'chime', label: 'Soft chime' },
  { id: 'bell', label: 'Desk bell' },
  { id: 'pulse', label: 'Pulse' }
] as const

export const RANGE_PRESETS = ['day', 'week', 'month'] as const
