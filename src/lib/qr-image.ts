/**
 * Draw a QR code: an SVG path for the page and a PNG file to download.
 *
 * Works on any grid of dark and light modules, so it needs no QR library and
 * no canvas (Brave adds noise to canvas pixels). The PNG is built byte by byte.
 */

/** A QR code as a square grid of modules. */
export type QrGrid = {
  size: number
  dark: (row: number, col: number) => boolean
}

/** Light border around the code, in modules. The QR standard asks for 4. */
export const QUIET_ZONE = 4

/** The most pixels per module qrRgb and pngBytes draw. */
export const MAX_QR_SCALE = 64

/** Width and height of the drawing in modules, border included. */
export function drawingSize(grid: QrGrid): number {
  return grid.size + 2 * QUIET_ZONE
}

/**
 * SVG path data for the dark modules, in module units with the border included,
 * for a viewBox of `0 0 drawingSize drawingSize`. Runs of dark modules in a row
 * become one rectangle, which keeps the path short.
 */
export function svgPath(grid: QrGrid): string {
  const parts: string[] = []
  for (let row = 0; row < grid.size; row++) {
    let col = 0
    while (col < grid.size) {
      if (!grid.dark(row, col)) {
        col++
        continue
      }
      const start = col
      while (col < grid.size && grid.dark(row, col)) {
        col++
      }
      const run = col - start
      parts.push(`M${start + QUIET_ZONE} ${row + QUIET_ZONE}h${run}v1h-${run}z`)
    }
  }
  return parts.join('')
}

/** Colours for RGB drawings: the site's darkest ink on white (scanners want dark on light). */
export const QR_DARK = [0x17, 0x13, 0x2b] as const
export const QR_LIGHT = [0xff, 0xff, 0xff] as const

/**
 * The QR code as RGB pixels (3 bytes each), `scale` pixels per module, quiet zone
 * included. Used for the ghost QR, which hides a message in these pixels.
 */
export function qrRgb(grid: QrGrid, scale: number): { width: number; height: number; rgb: Uint8Array<ArrayBuffer> } {
  if (!Number.isSafeInteger(scale) || scale < 1 || scale > MAX_QR_SCALE) {
    throw new RangeError(`Scale must be a whole number from 1 to ${MAX_QR_SCALE}`)
  }
  const side = drawingSize(grid) * scale
  const rgb = new Uint8Array(side * side * 3)
  for (let y = 0; y < side; y++) {
    const row = Math.floor(y / scale) - QUIET_ZONE
    for (let x = 0; x < side; x++) {
      const col = Math.floor(x / scale) - QUIET_ZONE
      const inside = row >= 0 && row < grid.size && col >= 0 && col < grid.size
      rgb.set(inside && grid.dark(row, col) ? QR_DARK : QR_LIGHT, (y * side + x) * 3)
    }
  }
  return { width: side, height: side, rgb }
}

// ---------- PNG ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 as used by PNG chunks. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Adler-32 as used at the end of zlib data. */
export function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (const byte of bytes) {
    a = (a + byte) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

/** Wrap bytes in a zlib stream of uncompressed ("stored") blocks. */
function zlibStored(data: Uint8Array): Uint8Array {
  const MAX_BLOCK = 65535
  const blocks = Math.max(1, Math.ceil(data.length / MAX_BLOCK))
  const out = new Uint8Array(2 + blocks * 5 + data.length + 4)
  const view = new DataView(out.buffer)
  out[0] = 0x78 // deflate, 32K window
  out[1] = 0x01 // no preset dictionary, fastest; (0x78 << 8 | 0x01) % 31 === 0
  let at = 2
  for (let i = 0; i < blocks; i++) {
    const start = i * MAX_BLOCK
    const length = Math.min(MAX_BLOCK, data.length - start)
    out[at] = i === blocks - 1 ? 1 : 0 // final-block flag, type 00 (stored)
    view.setUint16(at + 1, length, true)
    view.setUint16(at + 3, ~length & 0xffff, true)
    out.set(data.subarray(start, start + length), at + 5)
    at += 5 + length
  }
  view.setUint32(at, adler32(data))
  return out
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i)
  }
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

/**
 * A black-and-white PNG of the QR code: `scale` pixels per module, border included.
 * Uses 1 bit per pixel, so a typical code is a few kilobytes.
 */
export function pngBytes(grid: QrGrid, scale: number): Uint8Array<ArrayBuffer> {
  if (!Number.isSafeInteger(scale) || scale < 1 || scale > MAX_QR_SCALE) {
    throw new RangeError(`Scale must be a whole number from 1 to ${MAX_QR_SCALE}`)
  }
  const modules = drawingSize(grid)
  const width = modules * scale
  const rowBytes = Math.ceil(width / 8)

  // Each row: a filter byte (0 = none), then pixels at 1 bit each, 0 = black, 1 = white
  const raw = new Uint8Array(width * (1 + rowBytes)).fill(0xff)
  for (let y = 0; y < width; y++) {
    const rowStart = y * (1 + rowBytes)
    raw[rowStart] = 0
    const row = Math.floor(y / scale) - QUIET_ZONE
    for (let x = 0; x < width; x++) {
      const col = Math.floor(x / scale) - QUIET_ZONE
      const inside = row >= 0 && row < grid.size && col >= 0 && col < grid.size
      if (inside && grid.dark(row, col)) {
        raw[rowStart + 1 + (x >> 3)] &= ~(0x80 >> (x & 7))
      }
    }
  }

  const header = new Uint8Array(13)
  const headerView = new DataView(header.buffer)
  headerView.setUint32(0, width)
  headerView.setUint32(4, width)
  header[8] = 1 // bit depth
  header[9] = 0 // greyscale
  // compression, filter and interlace methods stay 0

  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  const parts = [
    new Uint8Array(signature),
    chunk('IHDR', header),
    chunk('IDAT', zlibStored(raw)),
    chunk('IEND', new Uint8Array(0)),
  ]
  const png = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of parts) {
    png.set(part, at)
    at += part.length
  }
  return png
}