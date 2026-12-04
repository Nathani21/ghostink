/**
 * Classic ciphers from the original Python desktop app (v1.1).
 *
 * Caesar, Reverse and Base64 are encodings, not encryption: anyone can undo
 * them. They are kept for the Cipher Lab and so packages made by the old app
 * still open.
 */

/** The three classic algorithms, spelled as they appear in packages. */
export type ClassicAlgorithm = 'Caesar' | 'Reverse' | 'Base64'

/** A result that is either a value or a friendly error message. */
export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

/** What a package opens to. `shift` is only set for Caesar. */
export type OpenedPackage = {
  text: string
  algorithm: ClassicAlgorithm
  shift: number | null
}

const ALPHABET_SIZE = 26
const LOWER_A = 'a'.charCodeAt(0)
const UPPER_A = 'A'.charCodeAt(0)

// Standard Base64 with correct padding; no whitespace or other characters.
const STRICT_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

// A lone half of a surrogate pair (e.g. "\uD800") is not real text. TextEncoder would turn it
// into U+FFFD, so the text would change: a sealed message would open differently, and
// different passwords would give the same key.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

/** True if `text` contains half of a surrogate pair on its own. */
export function hasLoneSurrogate(text: string): boolean {
  return LONE_SURROGATE.test(text)
}

/** True if `value` is one of the three classic algorithm names. */
export function isClassicAlgorithm(value: unknown): value is ClassicAlgorithm {
  return value === 'Caesar' || value === 'Reverse' || value === 'Base64'
}

/**
 * Shift each ASCII letter by `shift` places, keeping its case.
 * Other characters (digits, punctuation, accented letters, emoji) are unchanged.
 * Any whole number works: negative shifts go backwards, 29 acts like 3.
 */
export function caesarEncrypt(message: string, shift: number): string {
  if (!Number.isSafeInteger(shift)) {
    throw new RangeError('Shift must be a whole number')
  }
  const step = ((shift % ALPHABET_SIZE) + ALPHABET_SIZE) % ALPHABET_SIZE
  let result = ''
  for (const ch of message) {
    const code = ch.charCodeAt(0)
    if (ch >= 'a' && ch <= 'z') {
      result += String.fromCharCode(((code - LOWER_A + step) % ALPHABET_SIZE) + LOWER_A)
    } else if (ch >= 'A' && ch <= 'Z') {
      result += String.fromCharCode(((code - UPPER_A + step) % ALPHABET_SIZE) + UPPER_A)
    } else {
      result += ch
    }
  }
  return result
}

/** Undo `caesarEncrypt` with the same shift. */
export function caesarDecrypt(message: string, shift: number): string {
  if (!Number.isSafeInteger(shift)) {
    throw new RangeError('Shift must be a whole number')
  }
  return caesarEncrypt(message, -shift)
}

/**
 * Reverse the text by code point, like Python's `text[::-1]`,
 * so an emoji such as 😀 stays in one piece.
 */
export function reverseText(message: string): string {
  return Array.from(message).reverse().join('')
}

/** Encode bytes as standard Base64. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

/**
 * Decode standard Base64 to bytes. Rejects anything that isn't strict,
 * correctly padded Base64 (Python's old decoder silently skipped bad characters).
 */
export function base64ToBytes(text: string): Result<Uint8Array> {
  if (!STRICT_BASE64.test(text)) {
    return { ok: false, error: 'Not valid Base64' }
  }
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return { ok: true, value: bytes }
}

/**
 * Encode text as UTF-8, then Base64. RangeError for text with a lone surrogate
 * (half of an emoji), which UTF-8 can't hold: TextEncoder would quietly turn it into
 * U+FFFD, so decoding wouldn't give the same text back. Check user text with
 * `hasLoneSurrogate` first (the Cipher Lab does, in `runCipher`).
 */
export function base64Encode(message: string): string {
  if (hasLoneSurrogate(message)) {
    throw new RangeError('Text has a lone surrogate')
  }
  return bytesToBase64(new TextEncoder().encode(message))
}

/** Undo `base64Encode`. Fails on bad Base64 or bytes that aren't valid UTF-8. */
export function base64Decode(text: string): Result<string> {
  const bytes = base64ToBytes(text)
  if (!bytes.ok) {
    return bytes
  }
  try {
    // ignoreBOM keeps a leading U+FEFF that was part of the message
    const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.value)
    return { ok: true, value: decoded }
  } catch {
    return { ok: false, error: 'Not valid UTF-8 text' }
  }
}

/**
 * Wrap a message as a package, the format the Python app used:
 * Base64 of `{"msg": ..., "meta": {"alg": ..., "shift": ...}}`.
 * The algorithm and shift are stored in the open, so anyone can decode it.
 */
export function makePackage(message: string, algorithm: ClassicAlgorithm, shift?: number): string {
  let encoded: string
  let meta: { alg: ClassicAlgorithm; shift?: number }
  if (algorithm === 'Caesar') {
    if (shift === undefined) {
      throw new RangeError('Caesar needs a shift')
    }
    encoded = caesarEncrypt(message, shift)
    meta = { alg: 'Caesar', shift }
  } else if (algorithm === 'Reverse') {
    encoded = reverseText(message)
    meta = { alg: 'Reverse' }
  } else if (algorithm === 'Base64') {
    encoded = base64Encode(message)
    meta = { alg: 'Base64' }
  } else {
    throw new RangeError(`Unknown algorithm: ${String(algorithm)}`)
  }
  return base64Encode(JSON.stringify({ msg: encoded, meta }))
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Open a package made by `makePackage` or by the Python app (v1.0 / v1.1).
 * Whitespace around the package is ignored. A Caesar package without a
 * shift opens with shift 0, as the Python app did.
 */
export function openPackage(packageText: string): Result<OpenedPackage> {
  const invalid = { ok: false, error: 'This is not a valid package' } as const

  const json = base64Decode(packageText.trim())
  if (!json.ok) {
    return invalid
  }
  let data: unknown
  try {
    data = JSON.parse(json.value)
  } catch {
    return invalid
  }
  if (!isPlainObject(data) || typeof data.msg !== 'string') {
    return invalid
  }
  const meta = data.meta === undefined ? {} : data.meta
  if (!isPlainObject(meta)) {
    return invalid
  }

  const algorithm = meta.alg
  if (typeof algorithm !== 'string') {
    return invalid
  }
  if (!isClassicAlgorithm(algorithm)) {
    return { ok: false, error: `Unknown algorithm in package: ${algorithm}` }
  }

  if (algorithm === 'Caesar') {
    const shift = meta.shift === undefined ? 0 : meta.shift
    if (typeof shift !== 'number' || !Number.isSafeInteger(shift)) {
      return { ok: false, error: 'Package has an invalid Caesar shift' }
    }
    return { ok: true, value: { text: caesarDecrypt(data.msg, shift), algorithm, shift } }
  }
  if (algorithm === 'Reverse') {
    return { ok: true, value: { text: reverseText(data.msg), algorithm, shift: null } }
  }
  const decoded = base64Decode(data.msg)
  if (!decoded.ok) {
    return { ok: false, error: 'Package says Base64 but its message would not decode' }
  }
  return { ok: true, value: { text: decoded.value, algorithm, shift: null } }
}