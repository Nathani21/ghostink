/**
 * The Cipher Lab: run the classic ciphers both ways, and crack Caesar without its key.
 *
 * Caesar has only 26 possible shifts, so an attacker tries them all and keeps the
 * one that looks most like English. "Looks like English" is measured by comparing
 * letter counts with English letter frequencies (a chi-squared score: lower is
 * closer). Reverse and Base64 have no key at all.
 */

import { base64Decode, base64Encode, caesarDecrypt, caesarEncrypt, hasLoneSurrogate, reverseText } from './classic'
import type { ClassicAlgorithm, Result } from './classic'

export type Direction = 'encode' | 'decode'

export const LAB_BROKEN_CHARACTER =
  'This text has a broken character (half of an emoji or symbol). Retype it, or delete it.'
export const NOT_BASE64 =
  "This isn't Base64. Base64 uses only A-Z, a-z, 0-9, + and /, with = at the end to make the length a multiple of 4."
export const NOT_TEXT = "This Base64 is fine, but what's inside isn't text."

/**
 * Run a classic cipher. Caesar uses `shift` (a whole number); the others ignore it.
 * Base64 decoding ignores spaces and line breaks, which copied Base64 often has.
 */
export function runCipher(cipher: ClassicAlgorithm, direction: Direction, text: string, shift: number): Result<string> {
  if (cipher === 'Caesar') {
    return { ok: true, value: direction === 'encode' ? caesarEncrypt(text, shift) : caesarDecrypt(text, shift) }
  }
  if (cipher === 'Reverse') {
    return { ok: true, value: reverseText(text) }
  }
  if (direction === 'encode') {
    if (hasLoneSurrogate(text)) {
      return { ok: false, error: LAB_BROKEN_CHARACTER }
    }
    return { ok: true, value: base64Encode(text) }
  }
  const decoded = base64Decode(text.replace(/\s+/g, ''))
  if (!decoded.ok) {
    return { ok: false, error: decoded.error === 'Not valid Base64' ? NOT_BASE64 : NOT_TEXT }
  }
  return decoded
}

/**
 * How often each letter a-z appears in English text, in percent
 * (Lewand, "Cryptological Mathematics", 2000).
 */
export const ENGLISH_FREQUENCIES: readonly number[] = [
  8.167, 1.492, 2.782, 4.253, 12.702, 2.228, 2.015, 6.094, 6.966, 0.153, 0.772, 4.025, 2.406,
  6.749, 7.507, 1.929, 0.095, 5.987, 6.327, 9.056, 2.758, 0.978, 2.36, 0.15, 1.974, 0.074,
]

/** Below this many letters, the best guess is often wrong: the UI says so. */
export const MIN_CRACK_LETTERS = 20

/**
 * How many times each letter a-z appears (either case). Other characters, accented
 * letters included, are skipped, like Caesar skips them.
 */
export function letterCounts(text: string): number[] {
  const counts = new Array<number>(26).fill(0)
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i) | 0x20 // 'A'-'Z' to 'a'-'z'
    if (code >= 0x61 && code <= 0x7a) {
      counts[code - 0x61]++
    }
  }
  return counts
}

/**
 * How far the letters are from English: the chi-squared distance between the
 * counts and English frequencies. 0 is a perfect match; Infinity if there are no letters.
 */
export function englishScore(text: string): number {
  const counts = letterCounts(text)
  const total = counts.reduce((sum, n) => sum + n, 0)
  if (total === 0) {
    return Infinity
  }
  let score = 0
  for (let i = 0; i < 26; i++) {
    const expected = (total * ENGLISH_FREQUENCIES[i]) / 100
    score += (counts[i] - expected) ** 2 / expected
  }
  return score
}

export type CaesarGuess = { shift: number; text: string; score: number }

/**
 * Every possible Caesar shift (0-25) undone, most English-looking first; ties keep
 * the smaller shift first. `shift` is the shift the text was encoded with.
 * Empty if the text has no letters.
 */
export function crackCaesar(text: string): CaesarGuess[] {
  if (letterCounts(text).every((n) => n === 0)) {
    return []
  }
  const guesses: CaesarGuess[] = []
  for (let shift = 0; shift < 26; shift++) {
    const plain = caesarDecrypt(text, shift)
    guesses.push({ shift, text: plain, score: englishScore(plain) })
  }
  return guesses.sort((a, b) => a.score - b.score || a.shift - b.shift)
}