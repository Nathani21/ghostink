/**
 * Small helpers for turning a picked photo into pixels for hiding.
 */

import type { RgbImage } from './png'

/** Photos are scaled down to this many pixels on their long side, keeping the PNG a sensible size. */
export const MAX_PHOTO_SIDE = 2048

/** The size to draw a photo at: unchanged if it fits within `maxSide`, otherwise scaled down. */
export function fitWithin(width: number, height: number, maxSide = MAX_PHOTO_SIDE): { width: number; height: number } {
  if (!(width > 0 && height > 0)) {
    throw new RangeError('Width and height must be above 0')
  }
  const scale = Math.min(1, maxSide / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** Drop the alpha channel from canvas pixels (RGBA, 4 bytes each). */
export function rgbaToRgb(width: number, height: number, rgba: Uint8ClampedArray | Uint8Array): RgbImage {
  if (rgba.length !== width * height * 4) {
    throw new RangeError('Expected width x height x 4 bytes')
  }
  const rgb = new Uint8Array(width * height * 3)
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i]
    rgb[j + 1] = rgba[i + 1]
    rgb[j + 2] = rgba[i + 2]
  }
  return { width, height, rgb }
}

/** "8.4 MB", "640 KB": a file size for people. */
export function fileSize(bytes: number): string {
  if (bytes >= 1_000_000) {
    return `${(bytes / 1_000_000).toFixed(1)} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1000))} KB`
}
