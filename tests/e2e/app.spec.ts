import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function dashboard(app: ElectronApplication): Promise<Page> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const pages = app.windows()
    for (const page of pages) {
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
  const pages = app.windows()
  throw new Error(`Dashboard window not found. Windows: ${pages.map((page) => page.url()).join(', ')}`)
}

test('check-in, break, restore after restart, and checkout', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'worklog-e2e-'))
  const dbPath = join(dir, 'worklog.db')
  const env = { ...process.env, WORKLOG_DB_PATH: dbPath, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' }

  let app = await electron.launch({ args: ['.'], env })
  let page = await dashboard(app)

  await expect(page.getByRole('heading', { name: /Good|Working late/ })).toBeVisible()
  await expect(page.getByText('Not checked in').first()).toBeVisible()

  await page.getByRole('button', { name: 'Check in' }).first().click()
  await expect(page.getByRole('dialog', { name: 'Start your workday' })).toBeVisible()
  await page.getByRole('button', { name: 'Check in', exact: true }).last().click()

  await expect(page.getByRole('button', { name: 'Start break' })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText('Working', { exact: true }).first()).toBeVisible()
  expect(existsSync(dbPath)).toBe(true)

  await page.getByRole('button', { name: 'Start break' }).click()
  await expect(page.getByRole('button', { name: 'Resume work' })).toBeVisible()
  await page.getByRole('button', { name: 'Resume work' }).click()
  await expect(page.getByRole('button', { name: 'Start break' })).toBeVisible()

  for (const [nav, heading] of [
    ['Activity logs', 'Activity logs'],
    ['Reports', 'Reports'],
    ['Calendar', 'Calendar'],
    ['Settings', 'Settings'],
    ['Dashboard', 'Good']
  ] as const) {
    await page.getByRole('link', { name: nav }).click()
    if (nav === 'Dashboard') {
      await expect(page.getByRole('heading', { name: /Good|Working late/ })).toBeVisible()
    } else {
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
    }
  }

  // Restart with the same database: the active session must be restored.
  await app.close()
  app = await electron.launch({ args: ['.'], env })
  page = await dashboard(app)
  await expect(page.getByRole('button', { name: 'Start break' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Checked out').first()).not.toBeVisible()

  await page.getByRole('button', { name: 'Check out' }).click()
  await expect(page.getByRole('dialog', { name: 'Check out' })).toBeVisible()
  await page.getByRole('button', { name: 'Check out', exact: true }).last().click()
  await expect(page.getByText('Checked out').first()).toBeVisible({ timeout: 10_000 })

  await app.close()
})
