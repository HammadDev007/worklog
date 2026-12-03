import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAX_BYTES = 2 * 1024 * 1024

export class Logger {
  private file: string

  constructor(private readonly dir: string) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    this.file = join(dir, 'main.log')
  }

  private write(level: string, message: string, meta?: unknown): void {
    try {
      if (existsSync(this.file) && statSync(this.file).size > MAX_BYTES) {
        renameSync(this.file, join(this.dir, 'main.1.log'))
      }
      const detail = meta === undefined ? '' : ` ${safeJson(meta)}`
      appendFileSync(this.file, `${new Date().toISOString()} [${level}] ${message}${detail}\n`, 'utf8')
    } catch {
      /* logging must never break the app */
    }
  }

  info(message: string, meta?: unknown): void {
    this.write('info', message, meta)
  }

  warn(message: string, meta?: unknown): void {
    this.write('warn', message, meta)
  }

  error(message: string, meta?: unknown): void {
    this.write('error', message, meta)
  }
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}
