/**
 * Ghost QR: a QR code that opens an ordinary link when scanned, with a sealed
 * message hidden in its pixels (found again with "Open from a photo").
 */

import type { Result } from './classic'
import type { RgbImage } from './png'
import { MAX_QR_SCALE, drawingSize, qrRgb } from './qr-image'
import type { QrGrid } from './qr-image'
import { SHARE_PREFIX } from './share'
import { capacityBytes, hideSealed } from './stego'

/** Pixels per module at least: big enough to scan from a screen or print. */
export const MIN_GHOST_SCALE = 8

/** The image never grows past this many pixels per side. */
export const MAX_GHOST_SIDE = 2048

/** Longer visible links make denser codes that are harder to scan. */
export const MAX_GHOST_LINK = 500

export const GHOST_LINK_REQUIRED = 'Enter the link the QR code should open.'
export const GHOST_LINK_TOO_LONG = `Use a link of ${MAX_GHOST_LINK} characters or fewer, so the code stays easy to scan.`
export const GHOST_LINK_IS_SHARE_LINK =
  "That's a ghostink share link: anyone who scanned it would get the sealed message. Use an ordinary link."
export const TOO_LONG_FOR_GHOST_QR =
  'This message is too long for a ghost QR. Hide it in a photo instead, or use a shorter message.'

/** Check the visible link: not empty, not too long, and not a share link (that would give the message away). */
export function checkGhostLink(text: string): Result<string> {
  const link = text.trim()
  if (link === '') {
    return { ok: false, error: GHOST_LINK_REQUIRED }
  }
  if (link.length > MAX_GHOST_LINK) {
    return { ok: false, error: GHOST_LINK_TOO_LONG }
  }
  if (link.includes(SHARE_PREFIX)) {
    return { ok: false, error: GHOST_LINK_IS_SHARE_LINK }
  }
  return { ok: true, value: link }
}

/**
 * Pixels per module for a ghost QR: MIN_GHOST_SCALE, or more if the sealed message
 * needs more pixels. Null if even the largest image is too small: MAX_GHOST_SIDE
 * pixels per side, and at most MAX_QR_SCALE pixels per module (what qrRgb draws).
 */
export function ghostScale(modules: number, sealedBytes: number): number | null {
  for (let scale = MIN_GHOST_SCALE; scale <= MAX_QR_SCALE && modules * scale <= MAX_GHOST_SIDE; scale++) {
    const side = modules * scale
    if (capacityBytes(side, side) >= sealedBytes) {
      return scale
    }
  }
  return null
}

/** Draw `grid` (the visible link's QR code) and hide the sealed message in its pixels. */
export function makeGhostImage(grid: QrGrid, sealed: string): Result<RgbImage> {
  const sealedBytes = Math.floor((sealed.length * 3) / 4) // Base64url without padding
  const scale = ghostScale(drawingSize(grid), sealedBytes)
  if (scale === null) {
    return { ok: false, error: TOO_LONG_FOR_GHOST_QR }
  }
  const hidden = hideSealed(qrRgb(grid, scale), sealed)
  return hidden.ok ? hidden : { ok: false, error: TOO_LONG_FOR_GHOST_QR }
}