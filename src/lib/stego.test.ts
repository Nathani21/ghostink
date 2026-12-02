import { describe, expect, it } from 'vitest'
import { decodePng, encodePng } from './png'
import type { RgbImage } from './png'
import { seal, unseal } from './seal'
import { MAX_PHOTO_SIDE } from './photo'
import {
  MAX_PHOTO_CAPACITY,
  MIN_SEALED_BYTES,
  NO_HIDDEN_MESSAGE,
  TOO_LONG_FOR_PHOTO,
  capacityBytes,
  hideBytes,
  hideSealed,
  revealBytes,
  revealSealed,
  tooSmallMessage,
} from './stego'

/** A photo-like test image: smooth colours plus repeatable noise. */
function photo(width: number, height: number, seed = 1): RgbImage {
  const rgb = new Uint8Array(width * height * 3)
  let state = seed
  for (let i = 0; i < rgb.length; i++) {
    state = (state * 1103515245 + 12345) >>> 0
    const smooth = ((i % (width * 3)) * 255) / (width * 3)
    rgb[i] = Math.min(255, Math.max(0, Math.round(smooth + ((state >>> 16) % 41) - 20)))
  }
  return { width, height, rgb }
}

async function sealedText(message: string): Promise<string> {
  const result = await seal(message, 'correct horse battery', { iterations: 1_000 })
  if (!result.ok) {
    throw new Error(result.error)
  }
  return result.value
}

describe('capacityBytes', () => {
  it.each([
    [1, 1, 0],
    [3, 3, 0],
    [10, 10, 33], // 300 colour values = 37 bytes, minus 4 for the length
    [2048, 1536, 1_179_644],
  ])('%i x %i holds %i bytes', (width, height, bytes) => {
    expect(capacityBytes(width, height)).toBe(bytes)
  })
})

describe('hideBytes and revealBytes', () => {
  const cover = photo(20, 20)
  const payload = new TextEncoder().encode('hidden bytes, any bytes at all')

  it('round-trips', () => {
    const found = revealBytes(hideBytes(cover.rgb, payload))
    expect(found.ok && found.value.every((v, i) => v === payload[i]) && found.value.length === payload.length).toBe(true)
  })

  it('changes only the lowest bit of each value, by at most 1', () => {
    const hidden = hideBytes(cover.rgb, payload)
    expect(hidden.every((v, i) => (v >> 1) === (cover.rgb[i] >> 1) && Math.abs(v - cover.rgb[i]) <= 1)).toBe(true)
  })

  it('leaves the original pixels alone', () => {
    const before = new Uint8Array(cover.rgb)
    hideBytes(cover.rgb, payload)
    expect(cover.rgb.every((v, i) => v === before[i])).toBe(true)
  })

  it('fits exactly the capacity, and throws one byte past it', () => {
    const capacity = capacityBytes(20, 20)
    const full = new Uint8Array(capacity).fill(0xa5)
    const found = revealBytes(hideBytes(cover.rgb, full))
    expect(found.ok && found.value.length === capacity).toBe(true)
    expect(() => hideBytes(cover.rgb, new Uint8Array(capacity + 1))).toThrow('does not fit')
  })

  it('finds nothing in an all-black image (length 0)', () => {
    expect(revealBytes(new Uint8Array(300))).toEqual({ ok: false, error: NO_HIDDEN_MESSAGE })
  })

  it('finds nothing when the length is bigger than the image', () => {
    expect(revealBytes(new Uint8Array(300).fill(1))).toEqual({ ok: false, error: NO_HIDDEN_MESSAGE })
  })

  it('finds nothing in an image too small to hold a length', () => {
    expect(revealBytes(new Uint8Array(31))).toEqual({ ok: false, error: NO_HIDDEN_MESSAGE })
  })
})

describe('hideSealed and revealSealed', () => {
  it('hides a sealed message that then opens with the password', async () => {
    const sealed = await sealedText('Meet me at the old bridge at 6.')
    const hidden = hideSealed(photo(64, 48), sealed)
    expect(hidden.ok).toBe(true)
    if (!hidden.ok) return
    const found = revealSealed(hidden.value)
    expect(found).toEqual({ ok: true, value: sealed })
    expect(await unseal(sealed, 'correct horse battery')).toEqual({ ok: true, value: 'Meet me at the old bridge at 6.' })
  })

  it('survives being saved as a PNG and read back', async () => {
    const sealed = await sealedText('Unicode too: Café 😀 مرحبا')
    const hidden = hideSealed(photo(300, 200, 7), sealed)
    if (!hidden.ok) throw new Error(hidden.error)
    const decoded = await decodePng(await encodePng(hidden.value))
    if (!decoded.ok) throw new Error(decoded.error)
    const found = revealSealed(decoded.value)
    if (!found.ok) throw new Error(found.error)
    expect(await unseal(found.value, 'correct horse battery')).toEqual({ ok: true, value: 'Unicode too: Café 😀 مرحبا' })
  })

  it('says how big a photo is needed when the photo is too small', async () => {
    const sealed = await sealedText('x'.repeat(200)) // 252 bytes sealed
    expect(hideSealed(photo(10, 10), sealed)).toEqual({ ok: false, error: tooSmallMessage(252) })
  })

  it('suggests a size that really fits, and that ghostink would not scale down', () => {
    for (const bytes of [MIN_SEALED_BYTES, 252, 1000, 123_456, MAX_PHOTO_CAPACITY]) {
      const side = Number(/at least (\d+) ×/.exec(tooSmallMessage(bytes))?.[1])
      expect(capacityBytes(side, side) >= bytes && capacityBytes(side - 1, side - 1) < bytes).toBe(true)
      expect(side <= MAX_PHOTO_SIDE).toBe(true)
    }
  })

  it('holds 1,572,860 bytes at most (2048 x 2048)', () => {
    expect(MAX_PHOTO_CAPACITY).toBe(1_572_860)
  })

  it.each([MAX_PHOTO_CAPACITY + 1, 2_000_052])('says %i bytes is too long for any photo (no size advice)', (bytes) => {
    expect(tooSmallMessage(bytes)).toBe(TOO_LONG_FOR_PHOTO)
  })

  it('round-trips an empty message: the smallest sealed message (52 bytes)', async () => {
    const sealed = await sealedText('')
    const hidden = hideSealed(photo(16, 16), sealed)
    if (!hidden.ok) throw new Error(hidden.error)
    const found = revealSealed(hidden.value)
    expect(found).toEqual({ ok: true, value: sealed })
    if (!found.ok) return
    expect(atob(found.value.replace(/-/g, '+').replace(/_/g, '/')).length).toBe(MIN_SEALED_BYTES)
    expect(await unseal(found.value, 'correct horse battery')).toEqual({ ok: true, value: '' })
  })

  it('finds nothing in an ordinary photo', () => {
    expect(revealSealed(photo(100, 100, 42))).toEqual({ ok: false, error: NO_HIDDEN_MESSAGE })
  })

  it('finds nothing when the hidden bytes are not a sealed message', () => {
    const notSealed = hideBytes(photo(40, 40).rgb, new Uint8Array(60).fill(0x41))
    expect(revealSealed({ width: 40, height: 40, rgb: notSealed })).toEqual({ ok: false, error: NO_HIDDEN_MESSAGE })
  })

  it.each(['', 'not sealed', 'R0kB', 'AAAA'.repeat(30)])('refuses to hide %j (not a sealed message)', (text) => {
    expect(() => hideSealed(photo(64, 64), text)).toThrow('Only a sealed message')
  })
})