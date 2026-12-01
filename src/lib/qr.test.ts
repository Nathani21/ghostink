import { describe, expect, it } from 'vitest'
import { QR_TOO_LONG, makeQrGrid } from './qr'
import type { QrGrid } from './qr-image'

const LINK =
  'https://ghostink-nathani.vercel.app/#open=R0kBAQAJJ8B3gNRF1p5SEBE4_UJEqpQ4mKmqqe8UYRv7BKMXdGs2eukaxAA0NAl593aWeM1SjfvfJqTTHkQXU_3jerndNOYAd_jLktTFiP7IHVuJCaGLob_gVzvz4pN-xzc'

function gridOf(text: string): QrGrid {
  const result = makeQrGrid(text)
  if (!result.ok) {
    throw new Error(result.error)
  }
  return result.value
}

/** True if the 7x7 finder pattern (dark ring, light ring, dark 3x3 centre) starts at row, col. */
function hasFinder(grid: QrGrid, row: number, col: number): boolean {
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3))
      const expected = ring !== 2 // rings 3 (outer) and 0-1 (centre) are dark
      if (grid.dark(row + r, col + c) !== expected) {
        return false
      }
    }
  }
  return true
}

describe('makeQrGrid', () => {
  it('makes the smallest code (21 x 21) for short text', () => {
    expect(gridOf('hello').size).toBe(21)
  })

  it('makes a valid size for a share link', () => {
    const { size } = gridOf(LINK)
    expect(size > 21 && (size - 17) % 4 === 0).toBe(true)
  })

  it.each([
    ['short text', 'hello'],
    ['a share link', LINK],
  ])('has finder patterns in three corners for %s', (_label, text) => {
    const grid = gridOf(text)
    const far = grid.size - 7
    expect(hasFinder(grid, 0, 0) && hasFinder(grid, 0, far) && hasFinder(grid, far, 0)).toBe(true)
    expect(hasFinder(grid, far, far)).toBe(false)
  })

  // Every QR code has one module that is always dark, at row size - 8, column 8.
  // Reading the library's data in the wrong order (columns for rows) would move it.
  it.each([
    ['short text', 'hello'],
    ['a share link', LINK],
  ])('reads rows and columns the right way round for %s', (_label, text) => {
    const grid = gridOf(text)
    expect(grid.dark(grid.size - 8, 8)).toBe(true)
  })

  it('gives the same code for the same text', () => {
    const a = gridOf(LINK)
    const b = gridOf(LINK)
    let same = a.size === b.size
    for (let row = 0; row < a.size && same; row++) {
      for (let col = 0; col < a.size; col++) {
        same &&= a.dark(row, col) === b.dark(row, col)
      }
    }
    expect(same).toBe(true)
  })

  it('refuses text too long for any QR code', () => {
    expect(makeQrGrid('A'.repeat(5000))).toEqual({ ok: false, error: QR_TOO_LONG })
  })

  it('refuses empty text as a programming mistake', () => {
    expect(() => makeQrGrid('')).toThrow('needs some text')
  })

  it('encodes Unicode and emoji (as UTF-8 bytes)', () => {
    const grid = gridOf('Café naïve 😀 مرحبا 你好')
    expect(hasFinder(grid, 0, 0) && grid.dark(grid.size - 8, 8)).toBe(true)
  })

  // The largest QR code (version 40, 177 x 177) holds 2,331 bytes at level M.
  // Lower-case letters can only use byte mode, so this is the exact boundary.
  it('fits 2,331 bytes in the largest code at level M', () => {
    expect(gridOf('a'.repeat(2331)).size).toBe(177)
  })

  it('refuses one byte more than the largest code holds', () => {
    expect(makeQrGrid('a'.repeat(2332))).toEqual({ ok: false, error: QR_TOO_LONG })
  })

  it('counts bytes, not characters: 1,166 two-byte letters are one byte too many', () => {
    expect(gridOf('é'.repeat(1165)).size).toBe(177) // 2,330 bytes
    expect(makeQrGrid('é'.repeat(1166))).toEqual({ ok: false, error: QR_TOO_LONG }) // 2,332 bytes
  })
})
