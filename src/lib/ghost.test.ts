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
import { MAX_QR_SCALE, drawingSize, qrRgb } from './qr-image'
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

  it('never goes past the largest scale qrRgb draws, even when the image could be bigger', () => {
    const modules = 29 // the smallest QR code (21 modules) plus its quiet zone
    expect(modules * (MAX_QR_SCALE + 1)).toBeLessThanOrEqual(MAX_GHOST_SIDE)
    const side = modules * MAX_QR_SCALE
    expect(ghostScale(modules, capacityBytes(side, side))).toBe(MAX_QR_SCALE)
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

  it('says too long, without throwing, when the smallest QR code would need more than the largest scale', async () => {
    const grid = gridOf('a') // 21 modules
    const side = drawingSize(grid) * MAX_QR_SCALE
    const sealed = await sealedText('x'.repeat(capacityBytes(side, side))) // a little more once sealed
    expect(makeGhostImage(grid, sealed)).toEqual({ ok: false, error: TOO_LONG_FOR_GHOST_QR })
  })
})