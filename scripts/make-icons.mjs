import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
mkdirSync(join(root, 'build'), { recursive: true })
mkdirSync(join(root, 'src/main/assets'), { recursive: true })

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const name = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])), 0)
  return Buffer.concat([length, name, data, crc])
}

function encodePng(size, pixels) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const raw = Buffer.alloc((size * 4 + 1) * size)
  let offset = 0
  for (let y = 0; y < size; y += 1) {
    raw[offset] = 0
    offset += 1
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) * 4
      raw[offset] = pixels[i]
      raw[offset + 1] = pixels[i + 1]
      raw[offset + 2] = pixels[i + 2]
      raw[offset + 3] = pixels[i + 3]
      offset += 4
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function roundedRect(x, y, w, h, r) {
  const cx = Math.min(Math.max(x, r), w - r)
  const cy = Math.min(Math.max(y, r), h - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax
  const dy = by - ay
  const lengthSq = dx * dx + dy * dy || 1
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq))
  const x = ax + t * dx
  const y = ay + t * dy
  return Math.hypot(px - x, py - y)
}

function draw(size) {
  const SS = 4
  const pixels = Buffer.alloc(size * size * 4)
  const unit = size
  const cx = unit / 2
  const cy = unit / 2
  const ringRadius = unit * 0.27
  const ringWidth = unit * 0.055
  const handWidth = unit * 0.05

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const px = x + (sx + 0.5) / SS
          const py = y + (sy + 0.5) / SS
          if (!roundedRect(px, py, unit, unit, unit * 0.23)) continue
          const t = py / unit
          let cr = Math.round(79 + (99 - 79) * t)
          let cg = Math.round(70 + (102 - 70) * t)
          let cb = Math.round(229 + (241 - 229) * t)
          const distance = Math.hypot(px - cx, py - cy)
          const onRing = Math.abs(distance - ringRadius) <= ringWidth / 2
          const onHourHand =
            segmentDistance(px, py, cx, cy, cx, cy - ringRadius * 0.62) <= handWidth / 2
          const onMinuteHand =
            segmentDistance(px, py, cx, cy, cx + ringRadius * 0.72, cy + ringRadius * 0.1) <= handWidth / 2
          const onPin = distance <= handWidth * 0.85
          if (onRing || onHourHand || onMinuteHand || onPin) {
            cr = 255
            cg = 255
            cb = 255
          }
          r += cr
          g += cg
          b += cb
          a += 255
        }
      }
      const samples = SS * SS
      const i = (y * size + x) * 4
      const coverage = a / samples
      pixels[i] = Math.round(r / samples)
      pixels[i + 1] = Math.round(g / samples)
      pixels[i + 2] = Math.round(b / samples)
      pixels[i + 3] = Math.round(coverage)
    }
  }
  return pixels
}

function ico(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  const entries = []
  let offset = 6 + images.length * 16
  for (const image of images) {
    const entry = Buffer.alloc(16)
    entry[0] = image.size >= 256 ? 0 : image.size
    entry[1] = image.size >= 256 ? 0 : image.size
    entry[2] = 0
    entry[3] = 0
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(image.png.length, 8)
    entry.writeUInt32LE(offset, 12)
    entries.push(entry)
    offset += image.png.length
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)])
}

const sizes = [16, 32, 48, 256]
const pngs = sizes.map((size) => ({ size, png: encodePng(size, draw(size)) }))
writeFileSync(join(root, 'build/icon.ico'), ico(pngs))
writeFileSync(join(root, 'build/icon.png'), pngs[3].png)
const tray = pngs.find((image) => image.size === 32)
writeFileSync(join(root, 'src/main/assets/tray.png'), tray.png)
console.log(`icons written: build/icon.ico, build/icon.png, src/main/assets/tray.png (${pngs.length} sizes)`)
