/**
 * Hide a sealed message in a photo's pixels, and find it again.
 *
 * The message goes in the lowest bit of each red, green and blue value, starting
 * at the top-left pixel: first a 4-byte length (big-endian), then the sealed
 * message's bytes. Changing the lowest bit moves a colour by at most 1 out of 255,
 * which nobody can see. It survives only lossless copies of the PNG: chat apps that
 * recompress photos erase it.
 *
 * This hides the message from people, not from analysis tools: statistics can show
 * that the low bits were changed. What's hidden is still encrypted.
 */

import type { Result } from './classic'
import { MAX_PHOTO_SIDE, fileSize } from './photo'
import type { RgbImage } from './png'
import { base64UrlToBytes, bytesToBase64Url } from './seal'

const LENGTH_BYTES = 4
const MAGIC = [0x47, 0x49] // "GI": every sealed message starts with it

/** The smallest sealed message: 36-byte header, empty text, 16-byte tag. */
export const MIN_SEALED_BYTES = 52

export const NO_HIDDEN_MESSAGE =
  "No hidden message found in this photo. If it came through a chat app, it was probably compressed on the way: ask for it to be sent as a file."

/** How many message bytes fit in an image of this size. */
export function capacityBytes(width: number, height: number): number {
  return Math.max(0, Math.floor((width * height * 3) / 8) - LENGTH_BYTES)
}

/** The most any photo can hold once ghostink has scaled it to MAX_PHOTO_SIDE. */
export const MAX_PHOTO_CAPACITY = capacityBytes(MAX_PHOTO_SIDE, MAX_PHOTO_SIDE)

export const TOO_LONG_FOR_PHOTO =
  `This message is too long to hide in a photo: the most a photo can hold is about ${fileSize(MAX_PHOTO_CAPACITY)}. ` +
  'Use a shorter message, or send the text instead.'

/**
 * A friendly "too small" message, with the smallest square photo that would fit, or,
 * when no photo could (every photo is scaled to MAX_PHOTO_SIDE first), a "too long" one.
 */
export function tooSmallMessage(neededBytes: number): string {
  if (neededBytes > MAX_PHOTO_CAPACITY) {
    return TOO_LONG_FOR_PHOTO
  }
  const side = Math.ceil(Math.sqrt(((neededBytes + LENGTH_BYTES) * 8) / 3))
  return `This photo is too small for this message. Use a photo of at least ${side} × ${side} pixels, or a shorter message.`
}

/** Write `payload` (with its length first) into the low bits of a copy of `rgb`. */
export function hideBytes(rgb: Uint8Array, payload: Uint8Array): Uint8Array<ArrayBuffer> {
  const total = LENGTH_BYTES + payload.length
  if (total * 8 > rgb.length) {
    throw new RangeError('Payload does not fit')
  }
  const framed = new Uint8Array(total)
  new DataView(framed.buffer).setUint32(0, payload.length)
  framed.set(payload, LENGTH_BYTES)

  const out = new Uint8Array(rgb)
  for (let i = 0; i < total * 8; i++) {
    const bit = (framed[i >> 3] >> (7 - (i & 7))) & 1
    out[i] = (out[i] & 0xfe) | bit
  }
  return out
}

function readBytes(rgb: Uint8Array, startBit: number, count: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(count)
  for (let i = 0; i < count * 8; i++) {
    out[i >> 3] |= (rgb[startBit + i] & 1) << (7 - (i & 7))
  }
  return out
}

/**
 * Read back bytes written by `hideBytes`. Fails when the length doesn't make sense
 * for this image, which is what an ordinary photo looks like.
 */
export function revealBytes(rgb: Uint8Array): Result<Uint8Array<ArrayBuffer>> {
  if (rgb.length < LENGTH_BYTES * 8) {
    return { ok: false, error: NO_HIDDEN_MESSAGE }
  }
  const length = new DataView(readBytes(rgb, 0, LENGTH_BYTES).buffer).getUint32(0)
  if (length === 0 || (LENGTH_BYTES + length) * 8 > rgb.length) {
    return { ok: false, error: NO_HIDDEN_MESSAGE }
  }
  return { ok: true, value: readBytes(rgb, LENGTH_BYTES * 8, length) }
}

/**
 * Hide a sealed message (the Base64url text from `seal`) in an image.
 * Returns a new image; the original isn't changed.
 */
export function hideSealed(image: RgbImage, sealed: string): Result<RgbImage> {
  const bytes = base64UrlToBytes(sealed)
  if (!bytes.ok || bytes.value.length < MIN_SEALED_BYTES || bytes.value[0] !== MAGIC[0] || bytes.value[1] !== MAGIC[1]) {
    throw new RangeError('Only a sealed message can be hidden')
  }
  if (bytes.value.length > capacityBytes(image.width, image.height)) {
    return { ok: false, error: tooSmallMessage(bytes.value.length) }
  }
  return { ok: true, value: { width: image.width, height: image.height, rgb: hideBytes(image.rgb, bytes.value) } }
}

/** Find a sealed message hidden by `hideSealed`, as the Base64url text `unseal` takes. */
export function revealSealed(image: RgbImage): Result<string> {
  const found = revealBytes(image.rgb)
  if (!found.ok) {
    return found
  }
  const bytes = found.value
  if (bytes.length < MIN_SEALED_BYTES || bytes[0] !== MAGIC[0] || bytes[1] !== MAGIC[1]) {
    return { ok: false, error: NO_HIDDEN_MESSAGE }
  }
  return { ok: true, value: bytesToBase64Url(bytes) }
}