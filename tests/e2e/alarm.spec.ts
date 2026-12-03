import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../../src/main/db/connection'

test.describe.configure({ mode: 'serial' })

async function dashboard(app: ElectronApplication): Promise<Page> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    for (const page of app.windows()) {
      const url = page.url()
      if (url.includes('index.html') || (url.includes('localhost') && !url.includes('alarm') && !url.includes('audio'))) {
        await page.waitForLoadState('domcontentloaded')
        if (await page.getByText('WorkLog', { exact: true }).first().isVisible().catch(() => false)) {
          return page
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error('Dashboard window not found')
}

test('fires a real alarm, stops it, saves the entry, and continues', async () => {
  test.setTimeout(180_000)
  const dir = mkdtempSync(join(tmpdir(), 'worklog-alarm-e2e-'))
  const dbPath = join(dir, 'worklog.db')

  // Prepare a one-minute default interval and mute audio for the automated run.
  const setup = openDatabase({ file: dbPath })
  setup.sqlite.prepare('UPDATE settings SET default_reminder_interval_minutes = 1, alarm_volume = 0').run()
  setup.sqlite.close()

  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, WORKLOG_DB_PATH: dbPath, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' }
  })
  const page = await dashboard(app)

  await page.getByRole('button', { name: 'Check in' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Start your workday' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('every 1 min')).toBeVisible()
  await page.getByRole('button', { name: 'Check in', exact: true }).last().click()
  await expect(page.getByRole('button', { name: 'Start break' })).toBeVisible()

  // The alarm window is created when the reminder becomes due.
  const alarm = await app.waitForEvent('window', { timeout: 100_000 })
  await alarm.waitForLoadState('domcontentloaded')
  await expect(alarm.getByRole('button', { name: 'Stop alarm' })).toBeVisible({ timeout: 15_000 })

  await alarm.getByRole('button', { name: 'Stop alarm' }).click()
  const textarea = alarm.getByPlaceholder('Describe what you worked on during this period…')
  await expect(textarea).toBeVisible({ timeout: 10_000 })
  await expect(alarm.getByText(/Auto-saves “No activity reported” in/)).toBeVisible()

  await textarea.fill('Research notes and follow-ups')
  await alarm.getByRole('button', { name: 'Save activity' }).click()

  await expect(page.getByText('Research notes and follow-ups').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('1 pending')).not.toBeVisible()

  await page.getByRole('button', { name: 'Check out' }).click()
  const checkout = page.getByRole('dialog', { name: 'Check out' })
  await expect(checkout).toBeVisible()
  await page.getByRole('button', { name: 'Check out', exact: true }).last().click()
  await expect(page.getByText('Checked out').first()).toBeVisible({ timeout: 10_000 })

  await app.close()
})
