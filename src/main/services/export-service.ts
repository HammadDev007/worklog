import ExcelJS from 'exceljs'
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType
} from 'docx'
import { writeFile } from 'node:fs/promises'
import { DateTime } from 'luxon'
import type { DayReport, ExportResult, SettingsDTO } from '../../shared/types'
import { addDaysISO, formatDateLong, formatDuration, formatRange, formatTime, startOfWeekISO } from '../../shared/domain/time'
import type { Db } from '../db/connection'
import type { ReportService } from './report-service'
import { Repo } from '../db/repositories'

export interface ReportBundle {
  meta: { from: string; to: string; label: string; generatedAt: number; version: string }
  settings: SettingsDTO
  days: DayReport[]
}

export interface ExportTotals {
  sessions: number
  netMinutes: number
  breakMinutes: number
  unavailableMinutes: number
  expectedMinutes: number
  activityCount: number
}

const HEADER_FILL = 'FF4F46E5'
const HEADER_FONT = 'FFFFFFFF'
const SUBTLE_FILL = 'FFF1F5F9'
const BORDER = { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' }
const EXCEL_BORDER = { style: 'thin' as const, color: { argb: 'FFE2E8F0' } }

export function bundleTotals(bundle: ReportBundle): ExportTotals {
  const working = bundle.days.filter((day) => day.sessionId !== null)
  return {
    sessions: working.length,
    netMinutes: working.reduce((sum, day) => sum + day.netMinutes, 0),
    breakMinutes: working.reduce((sum, day) => sum + day.breakMinutes, 0),
    unavailableMinutes: working.reduce((sum, day) => sum + day.unavailableMinutes, 0),
    expectedMinutes: working.reduce((sum, day) => sum + day.expectedMinutes, 0),
    activityCount: working.reduce((sum, day) => sum + day.activityCount, 0)
  }
}

function hours(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100
}

function dateLabel(date: string): string {
  return DateTime.fromISO(date).toFormat('d LLL yyyy')
}

function statusLabel(day: DayReport): string {
  if (!day.sessionId) return 'No session'
  return day.status === 'active' ? 'In progress' : 'Completed'
}

function styleHeader(row: ExcelJS.Row): void {
  row.height = 22
  row.font = { bold: true, size: 10, color: { argb: HEADER_FONT } }
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
  row.alignment = { vertical: 'middle' }
}

function styleBody(worksheet: ExcelJS.Worksheet): void {
  worksheet.eachRow((row, index) => {
    if (index === 1) return
    row.font = { size: 10, color: { argb: 'FF0F172A' } }
    row.alignment = { vertical: 'middle' }
    row.eachCell((cell) => {
      cell.border = { bottom: EXCEL_BORDER }
    })
    if (index % 2 === 0) {
      row.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SUBTLE_FILL } }
      })
    }
  })
}

export class ExportService {
  constructor(
    private readonly reports: ReportService,
    private readonly conn: Db,
    private readonly version: string
  ) {}

  bundle(from: string, to: string, label?: string): ReportBundle {
    const repo = new Repo(this.conn)
    return {
      meta: {
        from,
        to,
        label: label ?? `${formatDateLong(DateTime.fromISO(from).toMillis())} – ${formatDateLong(
          DateTime.fromISO(to).toMillis()
        )}`,
        generatedAt: Date.now(),
        version: this.version
      },
      settings: repo.getSettings(),
      days: this.reports.range(from, to)
    }
  }

  async exportExcel(path: string, bundle: ReportBundle): Promise<ExportResult> {
    const workbook = new ExcelJS.Workbook()
    workbook.creator = 'WorkLog'
    workbook.created = new Date(bundle.meta.generatedAt)
    workbook.title = 'WorkLog report'
    this.writeDailySheet(workbook, bundle)
    this.writeActivitySheet(workbook, bundle)
    this.writeBreakSheet(workbook, bundle)
    this.writeWeeklySheet(workbook, bundle)
    this.writeMonthlySheet(workbook, bundle)
    await workbook.xlsx.writeFile(path)
    return { path, rows: bundle.days.length }
  }

  private writeDailySheet(workbook: ExcelJS.Workbook, bundle: ReportBundle): void {
    const sheet = workbook.addWorksheet('Daily Summary', { views: [{ state: 'frozen', ySplit: 1 }] })
    sheet.columns = [
      { header: 'Date', key: 'date', width: 15 },
      { header: 'Check-in', key: 'checkIn', width: 12 },
      { header: 'Check-out', key: 'checkOut', width: 12 },
      { header: 'Expected (h)', key: 'expected', width: 13 },
      { header: 'Session (h)', key: 'session', width: 12 },
      { header: 'Break (h)', key: 'breaks', width: 11 },
      { header: 'Unaccounted (h)', key: 'away', width: 16 },
      { header: 'Net (h)', key: 'net', width: 11 },
      { header: 'Activities', key: 'activities', width: 12 },
      { header: 'Target met', key: 'target', width: 12 },
      { header: 'Status', key: 'status', width: 14 }
    ]
    styleHeader(sheet.getRow(1))
    for (const day of bundle.days) {
      sheet.addRow({
        date: dateLabel(day.date),
        checkIn: day.checkInAt ? formatTime(day.checkInAt, bundle.settings.timeFormat) : '—',
        checkOut: day.checkOutAt ? formatTime(day.checkOutAt, bundle.settings.timeFormat) : '—',
        expected: day.sessionId ? hours(day.expectedMinutes) : '',
        session: day.sessionId ? hours(day.sessionMinutes) : '',
        breaks: day.sessionId ? hours(day.breakMinutes) : '',
        away: day.sessionId ? hours(day.unavailableMinutes) : '',
        net: day.sessionId ? hours(day.netMinutes) : '',
        activities: day.sessionId ? day.activityCount : '',
        target: day.sessionId ? (day.targetReached ? 'Yes' : 'No') : '',
        status: statusLabel(day)
      })
    }
    for (const key of ['expected', 'session', 'breaks', 'away', 'net']) {
      sheet.getColumn(key).numFmt = '0.00'
    }
    styleBody(sheet)
    sheet.autoFilter = { from: 'A1', to: 'K1' }
  }

  private writeActivitySheet(workbook: ExcelJS.Workbook, bundle: ReportBundle): void {
    const sheet = workbook.addWorksheet('Activity Logs', { views: [{ state: 'frozen', ySplit: 1 }] })
    sheet.columns = [
      { header: 'Date', key: 'date', width: 15 },
      { header: 'Start', key: 'start', width: 12 },
      { header: 'End', key: 'end', width: 12 },
      { header: 'Duration (min)', key: 'minutes', width: 14 },
      { header: 'Activity', key: 'activity', width: 58 },
      { header: 'Status', key: 'status', width: 16 },
      { header: 'Auto-generated', key: 'auto', width: 16 }
    ]
    styleHeader(sheet.getRow(1))
    for (const day of bundle.days) {
      for (const activity of day.activities) {
        if (activity.status === 'voided') continue
        sheet.addRow({
          date: dateLabel(day.date),
          start: formatTime(activity.periodStartAt, bundle.settings.timeFormat),
          end: formatTime(activity.periodEndAt, bundle.settings.timeFormat),
          minutes: Math.max(0, Math.round((activity.periodEndAt - activity.periodStartAt) / 60000)),
          activity: activity.description || (activity.status === 'missed' ? 'Unaccounted' : ''),
          status:
            activity.status === 'auto_timeout'
              ? 'Auto-saved'
              : activity.status === 'missed'
                ? 'Missed'
                : activity.status === 'unaccounted'
                  ? 'Unaccounted'
                  : activity.status === 'pending'
                    ? 'Pending'
                    : 'Saved',
          auto: activity.isAutoGenerated ? 'Yes' : 'No'
        })
      }
    }
    styleBody(sheet)
    sheet.autoFilter = { from: 'A1', to: 'G1' }
  }

  private writeBreakSheet(workbook: ExcelJS.Workbook, bundle: ReportBundle): void {
    const sheet = workbook.addWorksheet('Break Records', { views: [{ state: 'frozen', ySplit: 1 }] })
    sheet.columns = [
      { header: 'Date', key: 'date', width: 15 },
      { header: 'Type', key: 'type', width: 14 },
      { header: 'Start', key: 'start', width: 12 },
      { header: 'End', key: 'end', width: 12 },
      { header: 'Duration (min)', key: 'minutes', width: 14 },
      { header: 'Description', key: 'description', width: 42 }
    ]
    styleHeader(sheet.getRow(1))
    for (const day of bundle.days) {
      for (const record of day.breaks) {
        sheet.addRow({
          date: dateLabel(day.date),
          type: record.kind === 'system_gap' ? 'Unavailable' : 'Break',
          start: formatTime(record.startedAt, bundle.settings.timeFormat),
          end: record.endedAt ? formatTime(record.endedAt, bundle.settings.timeFormat) : '—',
          minutes: Math.max(0, Math.round(record.durationMs / 60000)),
          description: record.description ?? ''
        })
      }
    }
    styleBody(sheet)
  }

  private writeWeeklySheet(workbook: ExcelJS.Workbook, bundle: ReportBundle): void {
    const sheet = workbook.addWorksheet('Weekly Summary', { views: [{ state: 'frozen', ySplit: 1 }] })
    sheet.columns = [
      { header: 'Week of', key: 'week', width: 15 },
      { header: 'Days worked', key: 'days', width: 13 },
      { header: 'Expected (h)', key: 'expected', width: 13 },
      { header: 'Session (h)', key: 'session', width: 12 },
      { header: 'Break (h)', key: 'breaks', width: 11 },
      { header: 'Net (h)', key: 'net', width: 11 },
      { header: 'Activities', key: 'activities', width: 12 },
      { header: 'Avg net (h)', key: 'avg', width: 12 }
    ]
    styleHeader(sheet.getRow(1))

    const groups = new Map<string, DayReport[]>()
    for (const day of bundle.days) {
      const week = startOfWeekISO(day.date, bundle.settings.weekStartsOn)
      const list = groups.get(week) ?? []
      list.push(day)
      groups.set(week, list)
    }
    for (const [week, days] of [...groups.entries()].sort()) {
      const working = days.filter((day) => day.sessionId)
      if (!working.length) continue
      const net = working.reduce((sum, day) => sum + day.netMinutes, 0)
      sheet.addRow({
        week: dateLabel(week),
        days: working.length,
        expected: hours(working.reduce((sum, day) => sum + day.expectedMinutes, 0)),
        session: hours(working.reduce((sum, day) => sum + day.sessionMinutes, 0)),
        breaks: hours(working.reduce((sum, day) => sum + day.breakMinutes, 0)),
        net: hours(net),
        activities: working.reduce((sum, day) => sum + day.activityCount, 0),
        avg: hours(working.length ? Math.round(net / working.length) : 0)
      })
    }
    for (const key of ['expected', 'session', 'breaks', 'net', 'avg']) {
      sheet.getColumn(key).numFmt = '0.00'
    }
    styleBody(sheet)
  }

  private writeMonthlySheet(workbook: ExcelJS.Workbook, bundle: ReportBundle): void {
    const sheet = workbook.addWorksheet('Monthly Summary', { views: [{ state: 'frozen', ySplit: 1 }] })
    sheet.columns = [
      { header: 'Month', key: 'month', width: 16 },
      { header: 'Working days', key: 'days', width: 13 },
      { header: 'Expected (h)', key: 'expected', width: 13 },
      { header: 'Net (h)', key: 'net', width: 11 },
      { header: 'Break (h)', key: 'breaks', width: 11 },
      { header: 'Avg net (h)', key: 'avg', width: 12 },
      { header: 'Longest day (h)', key: 'longest', width: 15 },
      { header: 'Shortest day (h)', key: 'shortest', width: 15 },
      { header: 'Activities', key: 'activities', width: 12 }
    ]
    styleHeader(sheet.getRow(1))

    const groups = new Map<string, DayReport[]>()
    for (const day of bundle.days) {
      const month = day.date.slice(0, 7)
      const list = groups.get(month) ?? []
      list.push(day)
      groups.set(month, list)
    }
    for (const [month, days] of [...groups.entries()].sort()) {
      const working = days.filter((day) => day.sessionId)
      if (!working.length) continue
      const net = working.reduce((sum, day) => sum + day.netMinutes, 0)
      const sorted = [...working].sort((a, b) => a.netMinutes - b.netMinutes)
      sheet.addRow({
        month: DateTime.fromISO(`${month}-01`).toFormat('LLLL yyyy'),
        days: working.length,
        expected: hours(working.reduce((sum, day) => sum + day.expectedMinutes, 0)),
        net: hours(net),
        breaks: hours(working.reduce((sum, day) => sum + day.breakMinutes, 0)),
        avg: hours(working.length ? Math.round(net / working.length) : 0),
        longest: hours(sorted[sorted.length - 1].netMinutes),
        shortest: hours(sorted[0].netMinutes),
        activities: working.reduce((sum, day) => sum + day.activityCount, 0)
      })
    }
    for (const key of ['expected', 'net', 'breaks', 'avg', 'longest', 'shortest']) {
      sheet.getColumn(key).numFmt = '0.00'
    }
    styleBody(sheet)
  }

  async exportWord(path: string, bundle: ReportBundle): Promise<ExportResult> {
    const totals = bundleTotals(bundle)
    const children: Array<Paragraph | Table> = []

    children.push(
      new Paragraph({
        spacing: { after: 80 },
        children: [new TextRun({ text: 'WorkLog', bold: true, size: 20, color: '4F46E5' })]
      }),
      new Paragraph({
        heading: HeadingLevel.TITLE,
        children: [new TextRun({ text: 'Activity Report', bold: true, size: 48, color: '0F172A' })]
      }),
      new Paragraph({
        spacing: { after: 60 },
        children: [
          new TextRun({
            text: `${dateLabel(bundle.meta.from)} – ${dateLabel(bundle.meta.to)}`,
            size: 24,
            color: '475569'
          })
        ]
      }),
      new Paragraph({
        spacing: { after: 260 },
        children: [
          new TextRun({
            text: `Generated ${formatDateLong(bundle.meta.generatedAt)} at ${formatTime(
              bundle.meta.generatedAt,
              bundle.settings.timeFormat
            )} · WorkLog ${bundle.meta.version}`,
            size: 18,
            color: '94A3B8'
          })
        ]
      })
    )

    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        children: [new TextRun({ text: 'Summary', bold: true })]
      }),
      this.summaryTable(totals, bundle.settings)
    )

    children.push(
      new Paragraph({
        spacing: { before: 360, after: 120 },
        heading: HeadingLevel.HEADING_1,
        children: [new TextRun({ text: 'Daily activity', bold: true })]
      })
    )

    const working = bundle.days.filter((day) => day.sessionId !== null)
    if (!working.length) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: 'No sessions were recorded in this period.', italics: true, color: '64748B' })]
        })
      )
    }

    for (const day of working) {
      children.push(
        new Paragraph({
          spacing: { before: 240, after: 40 },
          heading: HeadingLevel.HEADING_2,
          children: [
            new TextRun({
              text: DateTime.fromISO(day.date).toFormat('cccc, d LLLL yyyy'),
              bold: true,
              size: 24
            })
          ]
        }),
        new Paragraph({
          spacing: { after: 120 },
          children: [
            new TextRun({
              text: [
                day.checkInAt ? `Check-in ${formatTime(day.checkInAt, bundle.settings.timeFormat)}` : 'Check-in —',
                day.checkOutAt ? `check-out ${formatTime(day.checkOutAt, bundle.settings.timeFormat)}` : 'in progress',
                `net ${formatDuration(day.netMinutes * 60000)}`,
                `breaks ${formatDuration(day.breakMinutes * 60000)}`,
                `expected ${formatDuration(day.expectedMinutes * 60000)}`,
                day.targetReached ? 'target met' : 'target not met'
              ].join(' · '),
              size: 19,
              color: '475569'
            })
          ]
        })
      )
      if (day.activities.length) {
        children.push(this.activityTable(day, bundle.settings))
      } else {
        children.push(
          new Paragraph({
            children: [new TextRun({ text: 'No activity entries.', italics: true, color: '94A3B8', size: 19 })]
          })
        )
      }
    }

    const doc = new Document({
      styles: {
        default: {
          document: { run: { font: 'Segoe UI', size: 21, color: '0F172A' } }
        }
      },
      sections: [
        {
          properties: {
            page: { margin: { top: 900, right: 900, bottom: 900, left: 900 } }
          },
          footers: {
            default: new Footer({
              children: [
                new Paragraph({
                  alignment: AlignmentType.RIGHT,
                  children: [
                    new TextRun({ text: 'WorkLog · ', size: 16, color: '94A3B8' }),
                    new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '94A3B8' })
                  ]
                })
              ]
            })
          },
          children
        }
      ]
    })

    const buffer = await Packer.toBuffer(doc)
    await writeFile(path, buffer)
    return { path, rows: bundle.days.length }
  }

  private summaryTable(totals: ExportTotals, settings: SettingsDTO): Table {
    const rows: Array<[string, string]> = [
      ['Sessions', String(totals.sessions)],
      ['Net working time', formatDuration(totals.netMinutes * 60000)],
      ['Break time', formatDuration(totals.breakMinutes * 60000)],
      ['Unaccounted time', formatDuration(totals.unavailableMinutes * 60000)],
      ['Expected time', formatDuration(totals.expectedMinutes * 60000)],
      ['Activities recorded', String(totals.activityCount)],
      ['Time format', settings.timeFormat === '24h' ? '24-hour' : '12-hour']
    ]
    return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: rows.map(
        ([label, value]) =>
          new TableRow({
            children: [
              new TableCell({
                width: { size: 40, type: WidthType.PERCENTAGE },
                shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
                borders: {
                  top: BORDER,
                  bottom: BORDER,
                  left: BORDER,
                  right: BORDER
                },
                children: [new Paragraph({ children: [new TextRun({ text: label, bold: true, size: 19 })] })]
              }),
              new TableCell({
                width: { size: 60, type: WidthType.PERCENTAGE },
                borders: { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER },
                children: [new Paragraph({ children: [new TextRun({ text: value, size: 19 })] })]
              })
            ]
          })
      )
    })
  }

  private activityTable(day: DayReport, settings: SettingsDTO): Table {
    const header = new TableRow({
      tableHeader: true,
      children: ['Period', 'Activity', 'Type'].map(
        (label, index) =>
          new TableCell({
            width: { size: index === 0 ? 26 : index === 1 ? 54 : 20, type: WidthType.PERCENTAGE },
            shading: { type: ShadingType.CLEAR, fill: 'EEF2FF' },
            borders: { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER },
            children: [
              new Paragraph({
                children: [new TextRun({ text: label, bold: true, size: 18, color: '3730A3' })]
              })
            ]
          })
      )
    })

    const rows = day.activities
      .filter((activity) => activity.status !== 'voided')
      .map(
        (activity) =>
          new TableRow({
            children: [
              new TableCell({
                borders: { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: formatRange(activity.periodStartAt, activity.periodEndAt, settings.timeFormat),
                        size: 18
                      })
                    ]
                  })
                ]
              }),
              new TableCell({
                borders: { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text:
                          activity.description ||
                          (activity.status === 'missed' ? 'Unaccounted time' : 'No activity reported'),
                        size: 18,
                        italics: !activity.description
                      })
                    ]
                  })
                ]
              }),
              new TableCell({
                borders: { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text:
                          activity.source === 'break_boundary'
                            ? 'Partial'
                            : activity.isAutoGenerated
                              ? 'Auto'
                              : activity.status === 'missed'
                                ? 'Missed'
                                : 'Manual',
                        size: 18,
                        color: '64748B'
                      })
                    ]
                  })
                ]
              })
            ]
          })
      )

    return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [header, ...rows]
    })
  }

  async exportJson(path: string): Promise<ExportResult> {
    const repo = new Repo(this.conn)
    const dump = {
      application: 'WorkLog',
      version: this.version,
      exportedAt: new Date().toISOString(),
      settings: repo.getSettings(),
      sessions: this.conn.sqlite.prepare('SELECT * FROM work_sessions ORDER BY id').all(),
      activities: this.conn.sqlite.prepare('SELECT * FROM activity_logs ORDER BY id').all(),
      breaks: this.conn.sqlite.prepare('SELECT * FROM break_records ORDER BY id').all(),
      reminders: this.conn.sqlite.prepare('SELECT * FROM reminder_records ORDER BY id').all()
    }
    await writeFile(path, JSON.stringify(dump, null, 2), 'utf8')
    return { path, rows: dump.sessions.length }
  }
}

export function defaultExportName(from: string, to: string, extension: string): string {
  const sameDay = from === to
  return sameDay
    ? `worklog-${from}.${extension}`
    : `worklog-${from}_to_${addDaysISO(to, 0)}.${extension}`
}
