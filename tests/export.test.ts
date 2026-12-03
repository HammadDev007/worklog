import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MINUTE } from '../src/shared/constants'
import { localDate } from '../src/shared/domain/time'
import { ExportService } from '../src/main/services/export-service'
import { ReportService } from '../src/main/services/report-service'
import { createEngine, lastFired, zipText } from './fixtures'

function completedDay() {
  const env = createEngine()
  env.engine.checkIn({ expectedMinutes: 300, intervalMinutes: 30 })

  env.clock.advance(30 * MINUTE)
  env.engine.tick()
  const first = lastFired(env.events)
  env.engine.acknowledge(first.payload.reminderId)
  env.engine.saveActivity(first.payload.activityId, 'Emails and planning')

  env.clock.advance(30 * MINUTE)
  env.engine.tick()
  const second = lastFired(env.events)
  env.engine.acknowledge(second.payload.reminderId)
  env.engine.saveActivity(second.payload.activityId, 'Client project work')

  env.clock.advance(30 * MINUTE)
  env.engine.checkOut()

  const date = localDate(env.clock.now())
  const reports = new ReportService(env.engine.repo, env.clock)
  const exporter = new ExportService(reports, env.conn, 'test')
  const dir = mkdtempSync(join(tmpdir(), 'worklog-export-'))
  return { env, date, reports, exporter, dir }
}

describe('reports', () => {
  it('aggregates a completed day from recorded intervals', () => {
    const { date, reports } = completedDay()
    const day = reports.day(date)
    expect(day.status).toBe('completed')
    expect(day.sessionMinutes).toBe(90)
    expect(day.netMinutes).toBe(90)
    expect(day.breakMinutes).toBe(0)
    expect(day.activityCount).toBe(2)
    expect(day.activities.map((activity) => activity.description)).toEqual([
      'Emails and planning',
      'Client project work',
      expect.stringContaining('')
    ])
  })

  it('produces weekly and monthly totals', () => {
    const { date, reports } = completedDay()
    const week = reports.week(date)
    expect(week.sessions).toBe(1)
    expect(week.totalNetMinutes).toBe(90)
    expect(week.averageNetMinutes).toBe(90)

    const month = reports.month(date.slice(0, 7))
    expect(month.workingDays).toBe(1)
    expect(month.totalNetMinutes).toBe(90)
    expect(month.longestDay?.date).toBe(date)
    expect(month.hourBuckets.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(2)
  })

  it('searches activity text with prefix matching and date filters', () => {
    const { date, reports } = completedDay()
    const hits = reports.search({ text: 'client', from: date, to: date })
    expect(hits).toHaveLength(1)
    expect(hits[0].activity.description).toBe('Client project work')

    const prefix = reports.search({ text: 'ema', from: date, to: date })
    expect(prefix).toHaveLength(1)

    const none = reports.search({ text: 'client', from: '2025-01-01', to: '2025-01-02' })
    expect(none).toHaveLength(0)
  })
})

describe('exports', () => {
  it('writes an Excel workbook with the five required sheets', async () => {
    const { date, exporter, dir } = completedDay()
    const path = join(dir, 'report.xlsx')
    const bundle = exporter.bundle(date, date)
    const result = await exporter.exportExcel(path, bundle)

    expect(result.path).toBe(path)
    expect(statSync(path).size).toBeGreaterThan(4000)

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(path)
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      'Daily Summary',
      'Activity Logs',
      'Break Records',
      'Weekly Summary',
      'Monthly Summary'
    ])

    const daily = workbook.getWorksheet('Daily Summary')
    expect(daily?.getRow(2).getCell(8).value).toBe(1.5)
    expect(daily?.getRow(2).getCell(11).value).toBe('Completed')

    const logs = workbook.getWorksheet('Activity Logs')
    const descriptions = [logs?.getRow(2).getCell(5).value, logs?.getRow(3).getCell(5).value]
    expect(descriptions).toContain('Emails and planning')
    expect(descriptions).toContain('Client project work')
  })

  it('writes a Word document containing the summary and activity text', async () => {
    const { date, exporter, dir } = completedDay()
    const path = join(dir, 'report.docx')
    const bundle = exporter.bundle(date, date)
    await exporter.exportWord(path, bundle)

    const buffer = readFileSync(path)
    expect(buffer.subarray(0, 2).toString('utf8')).toBe('PK')
    expect(buffer.length).toBeGreaterThan(5000)

    const document = zipText(buffer, 'word/document.xml')
    expect(document).toContain('Activity Report')
    expect(document).toContain('Emails and planning')
    expect(document).toContain('Net working time')
  })

  it('exports all tables as a JSON backup', async () => {
    const { exporter, dir } = completedDay()
    const path = join(dir, 'data.json')
    await exporter.exportJson(path)

    const dump = JSON.parse(readFileSync(path, 'utf8')) as {
      sessions: unknown[]
      activities: Array<{ description: string }>
      breaks: unknown[]
      reminders: unknown[]
    }
    expect(dump.sessions).toHaveLength(1)
    expect(dump.activities.length).toBeGreaterThanOrEqual(2)
    expect(dump.activities.some((activity) => activity.description === 'Client project work')).toBe(true)
  })
})
