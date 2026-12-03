import { z } from 'zod'

export const dateISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
export const monthISO = z.string().regex(/^\d{4}-\d{2}$/, 'Expected YYYY-MM')

export const emptyInput = z.object({}).optional()

export const checkInInput = z.object({
  expectedMinutes: z.number().int().min(1).max(1440),
  intervalMinutes: z.number().int().min(1).max(720)
})

export const activitySaveInput = z.object({
  id: z.number().int().positive(),
  description: z.string().trim().min(1).max(4000)
})

export const activityEditInput = z.object({
  id: z.number().int().positive(),
  description: z.string().trim().max(4000)
})

export const intervalInput = z.object({ minutes: z.number().int().min(1).max(720) })

export const reconcileInput = z.object({
  mode: z.enum(['describe', 'away', 'perSlot']),
  description: z.string().trim().max(4000).optional(),
  entries: z
    .array(
      z.object({
        activityId: z.number().int().positive(),
        description: z.string().trim().max(4000)
      })
    )
    .max(200)
    .optional()
})

export const settingsInput = z.object({
  defaultWorkingDurationMinutes: z.number().int().min(1).max(1440).optional(),
  defaultReminderIntervalMinutes: z.number().int().min(1).max(720).optional(),
  lastCustomWorkingDurationMinutes: z.number().int().min(1).max(1440).nullable().optional(),
  lastCustomReminderIntervalMinutes: z.number().int().min(1).max(720).nullable().optional(),
  alarmSound: z.enum(['chime', 'bell', 'pulse']).optional(),
  alarmVolume: z.number().int().min(0).max(100).optional(),
  alarmMaxRingMinutes: z.number().int().min(0).max(60).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  timeFormat: z.enum(['12h', '24h']).optional(),
  weekStartsOn: z.union([z.literal(0), z.literal(1)]).optional(),
  launchAtStartup: z.boolean().optional(),
  startMinimized: z.boolean().optional(),
  closeToTray: z.boolean().optional(),
  staleAfterTimeouts: z.number().int().min(1).max(10).optional()
})

export const dayInput = z.object({ date: dateISO })
export const weekInput = z.object({ date: dateISO })
export const monthInput = z.object({ month: monthISO })

export const searchInput = z.object({
  text: z.string().trim().max(200).optional(),
  from: dateISO.optional(),
  to: dateISO.optional(),
  limit: z.number().int().min(1).max(500).optional()
})

export const activitiesInput = z.object({
  from: dateISO.optional(),
  to: dateISO.optional(),
  limit: z.number().int().min(1).max(1000).optional()
})

export const exportInput = z.object({
  from: dateISO,
  to: dateISO,
  label: z.string().trim().max(120).optional()
})

export const backupRestoreInput = z.object({ path: z.string().min(1) })

export type CheckInInput = z.infer<typeof checkInInput>
export type ActivitySaveInput = z.infer<typeof activitySaveInput>
export type ReconcileInput = z.infer<typeof reconcileInput>
export type SettingsInput = z.infer<typeof settingsInput>
export type SearchInput = z.infer<typeof searchInput>
export type ActivitiesInput = z.infer<typeof activitiesInput>
export type ExportInput = z.infer<typeof exportInput>
