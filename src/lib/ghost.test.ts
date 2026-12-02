import { describe, expect, it } from 'vitest'
import {
  GHOST_LINK_IS_SHARE_LINK,
  GHOST_LINK_REQUIRED,
  GHOST_LINK_TOO_LONG,
  MAX_GHOST_LINK,
  MAX_GHOST_SIDE,
  MIN_GHOST_SCALE,
  TOO_LONG_FOR_GHOST_QR,
  checkGhostLink,
  ghostScale,
  makeGhostImage,
} from './ghost'
import { decodePng, encodePng } from './png'
import { makeQrGrid } from './qr'
import { QR_DARK, QR_LIGHT, drawingSize, qrRgb } from './qr-image'
import type { QrGrid } from './qr-image'
import { seal, unseal } from './seal'
import { capacityBytes, revealSealed } from './stego'

function gridOf(text: string): QrGrid {
  const made = makeQrGrid(text)
  if (!made.ok) throw new Error(made.error)
  return made.value
}

async function sealedText(message: string): Promise<string> {
  const result = await seal(message, 'correct horse battery', { iterations: 1_000 })
  if (!result.ok) throw new Error(result.error)
  return result.value
}

describe('checkGhostLink', () => {
  it('accepts an ordinary link, trimmed', () => {
    expect(checkGhostLink('  https://example.com/portfolio \n')).toEqual({ ok: true, value: 'https://example.com/portfolio' })
  })

  it.each(['', '   ', '\n'])('asks for a link when given %j', (text) => {
    expect(checkGhostLink(text)).toEqual({ ok: false, error: GHOST_LINK_REQUIRED })
  })

  it('accepts the longest allowed link and refuses one more character', () => {
    expect(checkGhostLink('a'.repeat(MAX_GHOST_LINK)).ok).toBe(true)
    expect(checkGhostLink('a'.repeat(MAX_GHOST_LINK + 1))).toEqual({ ok: false, error: GHOST_LINK_TOO_LONG })
  })

  it('refuses a share link, which would give the sealed message away', () => {
    expect(checkGhostLink('https://ghostink-nathani.vercel.app/#open=R0kBAQ')).toEqual({
      ok: false,
      error: GHOST_LINK_IS_SHARE_LINK,
    })
  })
})

describe('qrRgb', () => {
  it('draws modules as scale x scale blocks of dark ink on white, with the quiet zone', () => {
    const grid: QrGrid = { size: 2, dark: (row, col) => row === col }
    const scale = 3
    const image = qrRgb(grid, scale)
    expect(image.width).toBe(drawingSize(grid) * scale)
    const at = (x: number, y: number) => Array.from(image.rgb.slice((y * image.width + x) * 3, (y * image.width + x) * 3 + 3))
    expect(at(0, 0)).toEqual([...QR_LIGHT]) // quiet zone
    expect(at(4 * scale, 4 * scale)).toEqual([...QR_DARK]) // module (0, 0)
    expect(at(5 * scale + 2, 4 * scale)).toEqual([...QR_LIGHT]) // module (0, 1)
    expect(at(5 * scale + 2, 5 * scale + 2)).toEqual([...QR_DARK]) // module (1, 1)
  })

  it.each([0, 65, 2.5])('refuses scale %s', (scale) => {
    expect(() => qrRgb({ size: 1, dark: () => true }, scale)).toThrow('Scale')
  })
})

describe('ghostScale', () => {
  it('uses the minimum scale when the message fits', () => {
    expect(ghostScale(37, 100)).toBe(MIN_GHOST_SCALE)
  })

  it('grows just enough for a bigger message', () => {
    const modules = 37
    const needed = capacityBytes(modules * 20, modules * 20) // exactly what scale 20 holds
    expect(ghostScale(modules, needed)).toBe(20)
    expect(ghostScale(modules, needed + 1)).toBe(21)
  })

  it('gives up when even the largest image is too small', () => {
    const modules = 37
    const largest = Math.floor(MAX_GHOST_SIDE / modules)
    const side = modules * largest
    expect(ghostScale(modules, capacityBytes(side, side))).toBe(largest)
    expect(ghostScale(modules, capacityBytes(side, side) + 1)).toBe(null)
  })
})

describe('makeGhostImage', () => {
  it('hides a sealed message in the QR code of an ordinary link, through a PNG and back', async () => {
    const sealed = await sealedText('Meet me at the old bridge at 6.')
    const made = makeGhostImage(gridOf('https://example.com/portfolio'), sealed)
    if (!made.ok) throw new Error(made.error)
    const decoded = await decodePng(await encodePng(made.value))
    if (!decoded.ok) throw new Error(decoded.error)
    const found = revealSealed(decoded.value)
    if (!found.ok) throw new Error(found.error)
    expect(await unseal(found.value, 'correct horse battery')).toEqual({ ok: true, value: 'Meet me at the old bridge at 6.' })
  })

  it('keeps every pixel within 1 of the plain QR code (so it scans the same)', async () => {
    const grid = gridOf('https://example.com')
    const made = makeGhostImage(grid, await sealedText('hello'))
    if (!made.ok) throw new Error(made.error)
    const plain = qrRgb(grid, made.value.width / drawingSize(grid))
    expect(made.value.rgb.every((v, i) => Math.abs(v - plain.rgb[i]) <= 1)).toBe(true)
  })

  it('grows the image for a longer message', async () => {
    const grid = gridOf('https://example.com')
    const short = makeGhostImage(grid, await sealedText('hi'))
    const long = makeGhostImage(grid, await sealedText('x'.repeat(30_000)))
    expect(short.ok && long.ok && long.value.width > short.value.width).toBe(true)
  })

  it('says when a message is too long for a ghost QR', async () => {
    const sealed = await sealedText('x'.repeat(1_600_000))
    expect(makeGhostImage(gridOf('https://example.com'), sealed)).toEqual({ ok: false, error: TOO_LONG_FOR_GHOST_QR })
  })
})