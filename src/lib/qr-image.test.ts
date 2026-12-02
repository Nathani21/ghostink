import { describe, expect, it } from 'vitest'
import { MAX_QR_SCALE, QR_DARK, QR_LIGHT, QUIET_ZONE, adler32, crc32, drawingSize, pngBytes, qrRgb, svgPath } from './qr-image'
import type { QrGrid } from './qr-image'

/** A grid from rows of "#" (dark) and "." (light). */
function grid(rows: string[]): QrGrid {
  return { size: rows.length, dark: (row, col) => rows[row][col] === '#' }
}

const ascii = (text: string) => new TextEncoder().encode(text)

describe('checksums', () => {
  it('matches the standard CRC-32 check value', () => {
    expect(crc32(ascii('123456789'))).toBe(0xcbf43926)
  })

  it('matches the standard Adler-32 example', () => {
    expect(adler32(ascii('Wikipedia'))).toBe(0x11e60398)
  })

  it('handles empty input', () => {
    expect(crc32(new Uint8Array(0))).toBe(0)
    expect(adler32(new Uint8Array(0))).toBe(1)
  })
})

describe('svgPath', () => {
  it('adds the quiet zone around the code', () => {
    expect(drawingSize(grid(['#']))).toBe(1 + 2 * QUIET_ZONE)
    expect(svgPath(grid(['#']))).toBe('M4 4h1v1h-1z')
  })

  it('joins dark modules in a row into one rectangle', () => {
    expect(svgPath(grid(['###', '...', '#.#']))).toBe('M4 4h3v1h-3zM4 6h1v1h-1zM6 6h1v1h-1z')
  })

  it('draws nothing for an all-light grid', () => {
    expect(svgPath(grid(['..', '..']))).toBe('')
  })
})

/** Read a PNG made by pngBytes back into rows of 0 (black) and 1 (white). */
function readPng(png: Uint8Array): { width: number; height: number; pixels: number[][] } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  expect(Array.from(png.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  let at = 8
  let width = 0
  let height = 0
  const idat: number[] = []
  const types: string[] = []
  while (at < png.length) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...png.slice(at + 4, at + 8))
    const data = png.slice(at + 8, at + 8 + length)
    expect(view.getUint32(at + 8 + length)).toBe(crc32(png.slice(at + 4, at + 8 + length)))
    types.push(type)
    if (type === 'IHDR') {
      width = view.getUint32(at + 8)
      height = view.getUint32(at + 12)
      expect(Array.from(data.slice(8))).toEqual([1, 0, 0, 0, 0]) // 1 bit, greyscale, no interlace
    }
    if (type === 'IDAT') {
      idat.push(...data)
    }
    at += 12 + length
  }
  expect(types).toEqual(['IHDR', 'IDAT', 'IEND'])

  // zlib: 2-byte header, stored blocks, Adler-32
  const z = new Uint8Array(idat)
  expect(((z[0] << 8) | z[1]) % 31).toBe(0)
  const raw: number[] = []
  let p = 2
  for (;;) {
    const final = z[p] & 1
    expect(z[p] & 0b110).toBe(0) // stored block
    const len = z[p + 1] | (z[p + 2] << 8)
    const nlen = z[p + 3] | (z[p + 4] << 8)
    expect(len ^ 0xffff).toBe(nlen)
    raw.push(...z.slice(p + 5, p + 5 + len))
    p += 5 + len
    if (final) {
      break
    }
  }
  expect(new DataView(z.buffer, z.byteOffset).getUint32(p)).toBe(adler32(new Uint8Array(raw)))

  const rowBytes = Math.ceil(width / 8)
  const pixels: number[][] = []
  for (let y = 0; y < height; y++) {
    const start = y * (1 + rowBytes)
    expect(raw[start]).toBe(0) // filter: none
    const row: number[] = []
    for (let x = 0; x < width; x++) {
      row.push((raw[start + 1 + (x >> 3)] >> (7 - (x & 7))) & 1)
    }
    pixels.push(row)
  }
  return { width, height, pixels }
}

describe('pngBytes', () => {
  it('draws each module as a scale x scale block inside a white quiet zone', () => {
    const g = grid(['#.', '.#'])
    const scale = 3
    const { width, height, pixels } = readPng(pngBytes(g, scale))
    expect(width).toBe(drawingSize(g) * scale)
    expect(height).toBe(width)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const row = Math.floor(y / scale) - QUIET_ZONE
        const col = Math.floor(x / scale) - QUIET_ZONE
        const dark = row >= 0 && row < 2 && col >= 0 && col < 2 && g.dark(row, col)
        if (pixels[y][x] !== (dark ? 0 : 1)) {
          throw new Error(`pixel ${x},${y} is wrong`)
        }
      }
    }
  })

  it('handles widths that are not a multiple of 8', () => {
    const { width, pixels } = readPng(pngBytes(grid(['#']), 1)) // 9 pixels wide
    expect(width).toBe(9)
    expect(pixels[4]).toEqual([1, 1, 1, 1, 0, 1, 1, 1, 1])
  })

  it('splits large images into several zlib blocks', () => {
    const big = grid(Array.from({ length: 177 }, (_, r) => Array.from({ length: 177 }, (_, c) => ((r + c) % 2 ? '#' : '.')).join('')))
    const { width, pixels } = readPng(pngBytes(big, 4)) // over 65,535 bytes of pixel data
    expect(width).toBe(185 * 4)
    expect(pixels[16][16]).toBe(1) // first module (light)
    expect(pixels[16][20]).toBe(0) // second module (dark)
  })

  it.each([0, -1, 1.5, MAX_QR_SCALE + 1])('refuses scale %s', (scale) => {
    expect(() => pngBytes(grid(['#']), scale)).toThrow('Scale')
  })
})

describe('qrRgb', () => {
  it('draws modules as scale x scale blocks of dark ink on white, with the quiet zone', () => {
    const twoByTwo: QrGrid = { size: 2, dark: (row, col) => row === col }
    const scale = 3
    const image = qrRgb(twoByTwo, scale)
    expect(image.width).toBe(drawingSize(twoByTwo) * scale)
    expect(image.height).toBe(image.width)
    const at = (x: number, y: number) => Array.from(image.rgb.slice((y * image.width + x) * 3, (y * image.width + x) * 3 + 3))
    expect(at(0, 0)).toEqual([...QR_LIGHT]) // quiet zone
    expect(at(QUIET_ZONE * scale, QUIET_ZONE * scale)).toEqual([...QR_DARK]) // module (0, 0)
    expect(at((QUIET_ZONE + 1) * scale + 2, QUIET_ZONE * scale)).toEqual([...QR_LIGHT]) // module (0, 1)
    expect(at((QUIET_ZONE + 1) * scale + 2, (QUIET_ZONE + 1) * scale + 2)).toEqual([...QR_DARK]) // module (1, 1)
  })

  it('draws at the largest scale', () => {
    expect(qrRgb(grid(['#']), MAX_QR_SCALE).width).toBe(drawingSize(grid(['#'])) * MAX_QR_SCALE)
  })

  it.each([0, -1, 2.5, MAX_QR_SCALE + 1])('refuses scale %s', (scale) => {
    expect(() => qrRgb(grid(['#']), scale)).toThrow('Scale')
  })
})