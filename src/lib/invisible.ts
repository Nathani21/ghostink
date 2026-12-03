/**
 * Hide a sealed message in ordinary text as invisible characters, and find it again.
 *
 * Each bit becomes one zero-width character: ZERO WIDTH NON-JOINER (U+200C) for 0,
 * ZERO WIDTH JOINER (U+200D) for 1. Both draw nothing, and both are needed by
 * Persian, Indic scripts and emoji, so apps have good reason to keep them. The run goes right
 * after the first word: first a 4-byte length (big-endian), then the sealed
 * message's bytes, 8 characters per byte.
 *
 * Like photos, this hides the message from people, not from tools: any app that
 * shows invisible characters reveals the run. What's hidden is still encrypted.
 */

import type { Result } from './classic'
import { base64UrlToBytes, bytesToBase64Url } from './seal'
import { MIN_SEALED_BYTES } from './stego'

export const ZERO = '‌'
export const ONE = '‍'

const LENGTH_BYTES = 4
const MAGIC = [0x47, 0x49] // "GI": every sealed message starts with it
const RUN = /[‌‍]+/g

/** Longer cover text is fine for a sentence or a paragraph, and keeps the form quick. */
export const MAX_COVER_LENGTH = 1000

/** Keeps the result small enough to paste into most apps. */
export const MAX_INVISIBLE = 32_768

/** The most sealed-message bytes that fit in MAX_INVISIBLE characters. */
export const MAX_TEXT_BYTES = MAX_INVISIBLE / 8 - LENGTH_BYTES

/**
 * Runs at least this long (the length alone) count as a hidden message, whole or not.
 * Ordinary text never has that many in a row: Persian uses single U+200C, emoji single U+200D.
 */
const MIN_RUN = LENGTH_BYTES * 8

export const COVER_REQUIRED = 'Write the ordinary text the message should hide in.'
export const COVER_TOO_LONG = `Use ${MAX_COVER_LENGTH.toLocaleString('en-US')} characters or fewer.`
export const COVER_HAS_MESSAGE =
  'This text already has a message hidden in it. Start from text you typed yourself.'
export const TOO_LONG_FOR_TEXT =
  'This message is too long to hide in text. Hide it in a photo instead, or use a shorter message.'
export const INCOMPLETE_IN_TEXT =
  'This text has part of a hidden message, but not all of it. Copy the whole text, or ask for it to be sent again.'
export const COVER_NO_PLACE =
  "This text ends in an invisible character, so the message can't be added cleanly. Add another word."
export const NOT_SEALED = 'Only a sealed message can be hidden in text.'

/** Every run of zero-width characters, longest first. */
function runs(text: string): string[] {
  return (text.match(RUN) ?? []).sort((a, b) => b.length - a.length)
}

/** The bytes as invisible characters, most significant bit first. */
export function toInvisible(bytes: Uint8Array): string {
  let out = ''
  for (const byte of bytes) {
    for (let bit = 7; bit >= 0; bit--) {
      out += (byte >> bit) & 1 ? ONE : ZERO
    }
  }
  return out
}

/** Bytes back from a run of invisible characters. RangeError if its length isn't a multiple of 8. */
export function fromInvisible(run: string): Uint8Array<ArrayBuffer> {
  if (run.length % 8 !== 0) {
    throw new RangeError('A run must be a whole number of bytes')
  }
  const bytes = new Uint8Array(run.length / 8)
  for (let i = 0; i < run.length; i++) {
    if (run[i] === ONE) {
      bytes[i >> 3] |= 0x80 >> (i & 7)
    } else if (run[i] !== ZERO) {
      throw new RangeError('A run holds only ZERO and ONE')
    }
  }
  return bytes
}

/**
 * Where the run goes: right after the first word that doesn't end in U+200C or U+200D,
 * or at the end of the text. Null if every place touches one of them: the run would
 * join that character and stop being readable.
 */
export function insertAt(cover: string): number | null {
  const match = /[^\s\u200C\u200D](?=\s)/.exec(cover)
  if (match !== null) {
    return match.index + 1
  }
  const end = cover.trimEnd().length
  return end > 0 && cover[end - 1] !== ZERO && cover[end - 1] !== ONE ? end : null
}

/** Hide `sealed` (a sealed message) in `cover`, which looks the same afterwards. */
export function hideInText(cover: string, sealed: string): Result<string> {
  if (cover.trim() === '') {
    return { ok: false, error: COVER_REQUIRED }
  }
  if (cover.length > MAX_COVER_LENGTH) {
    return { ok: false, error: COVER_TOO_LONG }
  }
  if ((runs(cover)[0]?.length ?? 0) >= MIN_RUN) {
    return { ok: false, error: COVER_HAS_MESSAGE }
  }
  const bytes = base64UrlToBytes(sealed.trim())
  if (!bytes.ok || bytes.value.length < MIN_SEALED_BYTES || MAGIC.some((b, i) => bytes.value[i] !== b)) {
    return { ok: false, error: NOT_SEALED }
  }
  if (bytes.value.length > MAX_TEXT_BYTES) {
    return { ok: false, error: TOO_LONG_FOR_TEXT }
  }
  const framed = new Uint8Array(LENGTH_BYTES + bytes.value.length)
  new DataView(framed.buffer).setUint32(0, bytes.value.length)
  framed.set(bytes.value, LENGTH_BYTES)
  const at = insertAt(cover)
  if (at === null) {
    return { ok: false, error: COVER_NO_PLACE }
  }
  return { ok: true, value: cover.slice(0, at) + toInvisible(framed) + cover.slice(at) }
}

/**
 * The sealed message hidden in `text`: null if there's none (no run of MIN_RUN or more),
 * an error if the longest run is cut short, grew, or doesn't hold a sealed message.
 */
export function revealFromText(text: string): Result<string> | null {
  const run = runs(text)[0]
  if (run === undefined || run.length < MIN_RUN) {
    return null
  }
  const head = fromInvisible(run.slice(0, LENGTH_BYTES * 8))
  const length = new DataView(head.buffer).getUint32(0)
  if (run.length % 8 !== 0 || run.length !== (LENGTH_BYTES + length) * 8) {
    return { ok: false, error: INCOMPLETE_IN_TEXT }
  }
  const bytes = fromInvisible(run.slice(LENGTH_BYTES * 8))
  if (bytes.length < MIN_SEALED_BYTES || MAGIC.some((b, i) => bytes[i] !== b)) {
    return { ok: false, error: INCOMPLETE_IN_TEXT }
  }
  return { ok: true, value: bytesToBase64Url(bytes) }
}