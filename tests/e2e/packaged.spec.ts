import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const exe = join(process.cwd(), 'release', 'win-unpacked', 'WorkLog.exe')
const enabled = process.env.WORKLOG_PACKAGED_SMOKE === '1' && existsSync(exe)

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
  throw new Error(`Dashboard window not found in packaged app. Windows: ${app.windows().map((page) => page.url()).join(', ')}`)
}

test.skip(!enabled, 'Set WORKLOG_PACKAGED_SMOKE=1 after building the installer to run this test.')

test('packaged build starts, tracks a session, and checks out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'worklog-packaged-'))
  const dbPath = join(dir, 'worklog.db')
  const app = await electron.launch({
    executablePath: exe,
    args: [],
    env: { ...process.env, WORKLOG_DB_PATH: dbPath, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' }
  })

  try {
    const page = await dashboard(app)
    await expect(page.getByRole('heading', { name: /Good|Working late/ })).toBeVisible()
    await expect(page.getByText('Not checked in').first()).toBeVisible()

    // The packaged app must load its preload bridge and native SQLite module.
    await page.getByRole('button', { name: 'Check in' }).first().click()
    await expect(page.getByRole('dialog', { name: 'Start your workday' })).toBeVisible()
    await page.getByRole('button', { name: 'Check in', exact: true }).last().click()
    await expect(page.getByRole('button', { name: 'Start break' })).toBeVisible({ timeout: 15_000 })
    expect(existsSync(dbPath)).toBe(true)

    await page.getByRole('button', { name: 'Check out' }).click()
    await expect(page.getByRole('dialog', { name: 'Check out' })).toBeVisible()
    await page.getByRole('button', { name: 'Check out', exact: true }).last().click()
    await expect(page.getByText('Checked out').first()).toBeVisible({ timeout: 10_000 })
  } finally {
    await app.close()
  }
})
