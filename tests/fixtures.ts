import { inflateRawSync } from 'node:zlib'
import { openDatabase, type Db } from '../src/main/db/connection'
import { Engine, type Clock } from '../src/main/services/engine'
import type { EngineEvent } from '../src/shared/types'

export class FakeClock implements Clock {
  private wall: number
  private mono: number

  constructor(start: number) {
    this.wall = start
    this.mono = 0
  }

  now(): number {
    return this.wall
  }

  monotonic(): number {
    return this.mono
  }

  advance(ms: number): void {
    this.wall += ms
    this.mono += ms
  }

  /** Wall clock only — simulates a manual clock change. */
  driftWall(ms: number): void {
    this.wall += ms
  }

  setWall(ts: number): void {
    this.wall = ts
  }
}

export interface TestEnv {
  conn: Db
  clock: FakeClock
  engine: Engine
  events: EngineEvent[]
  start: number
}

export function createEngine(start = new Date(2026, 0, 5, 7, 30, 0, 0).getTime(), file = ':memory:'): TestEnv {
  const conn = openDatabase({ file })
  const clock = new FakeClock(start)
  const engine = new Engine(conn, clock, 'test')
  const events: EngineEvent[] = []
  engine.onEvent((event) => events.push(event))
  engine.init()
  return { conn, clock, engine, events, start }
}

export function lastFired(events: EngineEvent[]): Extract<EngineEvent, { type: 'fired' }> {
  const fired = events.filter((event): event is Extract<EngineEvent, { type: 'fired' }> => event.type === 'fired')
  if (!fired.length) throw new Error('No fired event recorded')
  return fired[fired.length - 1]
}

export interface ZipEntry {
  name: string
  data: Buffer
  compression: number
}

/** Minimal ZIP reader so DOCX/Excel structure can be asserted without extra deps. */
export function readZip(buffer: Buffer): ZipEntry[] {
  let eocd = -1
  for (let index = buffer.length - 22; index >= 0; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      eocd = index
      break
    }
  }
  if (eocd === -1) throw new Error('ZIP end of central directory not found')
  const count = buffer.readUInt16LE(eocd + 10)
  const offset = buffer.readUInt32LE(eocd + 16)
  const entries: ZipEntry[] = []
  let cursor = offset
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Bad central directory entry')
    const compression = buffer.readUInt16LE(cursor + 10)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize)
    entries.push({
      name,
      compression,
      data: compression === 0 ? Buffer.from(compressed) : inflateRawSync(compressed)
    })
    cursor += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

export function zipText(buffer: Buffer, name: string): string {
  const entry = readZip(buffer).find((item) => item.name === name)
  if (!entry) throw new Error(`ZIP entry ${name} not found`)
  return entry.data.toString('utf8')
}
