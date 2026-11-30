/**
 * Real encryption: seal a message with a password, and unseal it again.
 *
 * AES-256-GCM from Web Crypto, with the key derived from the password by
 * PBKDF2-SHA256. GCM also detects any change to a sealed package.
 *
 * Package format v1 (bytes, shown as Base64url text):
 *
 *   offset  size  field
 *   0       2     magic "GI"
 *   2       1     format version (1)
 *   3       1     key derivation id (1 = PBKDF2-SHA256)
 *   4       4     iterations, big-endian
 *   8       16    salt
 *   24      12    nonce (AES-GCM IV)
 *   36      16+   ciphertext followed by the 16-byte GCM tag
 *
 * The 36-byte header is passed to AES-GCM as additional data, so changing
 * any header byte also makes opening fail.
 */

import { base64ToBytes, bytesToBase64 } from './classic'
import type { Result } from './classic'

/** OWASP's recommended minimum for PBKDF2-HMAC-SHA256 (checked Nov 2026). */
export const DEFAULT_ITERATIONS = 600_000

/** Packages asking for more work than this are refused, so a crafted one can't freeze the page. */
export const MAX_ITERATIONS = 10_000_000

export const FORMAT_VERSION = 1
const MAGIC = [0x47, 0x49] // "GI"
const KDF_PBKDF2_SHA256 = 1
const SALT_LENGTH = 16
const NONCE_LENGTH = 12
const TAG_LENGTH = 16
const HEADER_LENGTH = 2 + 1 + 1 + 4 + SALT_LENGTH + NONCE_LENGTH // 36

/** Shown for a wrong password and for a changed package alike, so neither gives the other away. */
export const WRONG_PASSWORD_OR_CHANGED = 'Wrong password, or the message was changed'
export const NOT_A_PACKAGE = 'This is not a ghostink package'
export const NEWER_VERSION = 'This package was made by a newer version of ghostink'
export const PASSWORD_REQUIRED = 'Enter a password'
export const BROKEN_CHARACTER = 'The message or password contains a broken character'

export type RandomBytes = (length: number) => Uint8Array<ArrayBuffer>

export type SealOptions = {
  /** PBKDF2 iterations; tests use a small number to stay fast. */
  iterations?: number
  /** Source of salt and nonce bytes; tests pass a fixed one. */
  randomBytes?: RandomBytes
}

const secureRandomBytes: RandomBytes = (length) => crypto.getRandomValues(new Uint8Array(length))

/** Encode bytes as Base64url without padding (safe in URLs and QR codes). */
export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Decode Base64url without padding. Rejects any other character. */
export function base64UrlToBytes(text: string): Result<Uint8Array<ArrayBuffer>> {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) {
    return { ok: false, error: 'Not valid Base64url' }
  }
  const standard = text.replace(/-/g, '+').replace(/_/g, '/')
  const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4)
  const bytes = base64ToBytes(padded)
  if (!bytes.ok) {
    return bytes
  }
  return { ok: true, value: new Uint8Array(bytes.value) }
}

// A lone half of a surrogate pair (e.g. "\uD800") is not real text. TextEncoder would turn it
// into U+FFFD, so the message would change and different passwords would give the same key.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

/** True if `text` contains half of a surrogate pair on its own. */
export function hasLoneSurrogate(text: string): boolean {
  return LONE_SURROGATE.test(text)
}

// Accented letters can be typed as one character or two (e + accent); NFC makes them match
function passwordBytes(password: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(password.normalize('NFC'))
}

async function deriveKey(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey('raw', passwordBytes(password), 'PBKDF2', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/**
 * Seal `message` with `password`. Each call uses a fresh salt and nonce,
 * so sealing the same message twice gives different packages.
 * Throws RangeError for an out-of-range `iterations` option (a programming mistake).
 */
export async function seal(
  message: string,
  password: string,
  options: SealOptions = {},
): Promise<Result<string>> {
  const iterations = options.iterations ?? DEFAULT_ITERATIONS
  if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) {
    throw new RangeError(`Iterations must be a whole number from 1 to ${MAX_ITERATIONS}`)
  }
  if (password.length === 0) {
    return { ok: false, error: PASSWORD_REQUIRED }
  }
  if (hasLoneSurrogate(message) || hasLoneSurrogate(password)) {
    return { ok: false, error: BROKEN_CHARACTER }
  }
  const randomBytes = options.randomBytes ?? secureRandomBytes
  const salt = randomBytes(SALT_LENGTH)
  const nonce = randomBytes(NONCE_LENGTH)
  if (salt.length !== SALT_LENGTH || nonce.length !== NONCE_LENGTH) {
    throw new RangeError('randomBytes returned the wrong number of bytes')
  }

  const header = new Uint8Array(HEADER_LENGTH)
  header.set(MAGIC, 0)
  header[2] = FORMAT_VERSION
  header[3] = KDF_PBKDF2_SHA256
  new DataView(header.buffer).setUint32(4, iterations)
  header.set(salt, 8)
  header.set(nonce, 24)

  const key = await deriveKey(password, salt, iterations)
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: header },
    key,
    new TextEncoder().encode(message),
  )

  const sealed = new Uint8Array(HEADER_LENGTH + ciphertext.byteLength)
  sealed.set(header, 0)
  sealed.set(new Uint8Array(ciphertext), HEADER_LENGTH)
  return { ok: true, value: bytesToBase64Url(sealed) }
}

/**
 * Open a package made by `seal` with the same password. Whitespace around it is ignored.
 * Once the text is recognised as a v1 package ("GI" and version 1), any damage to it
 * gives the same error as a wrong password: the header is part of what GCM checks.
 */
export async function unseal(packageText: string, password: string): Promise<Result<string>> {
  const decoded = base64UrlToBytes(packageText.trim())
  if (!decoded.ok) {
    return { ok: false, error: NOT_A_PACKAGE }
  }
  const bytes = decoded.value
  if (bytes.length < 3 || bytes[0] !== MAGIC[0] || bytes[1] !== MAGIC[1]) {
    return { ok: false, error: NOT_A_PACKAGE }
  }
  if (bytes[2] > FORMAT_VERSION) {
    return { ok: false, error: NEWER_VERSION }
  }
  if (bytes[2] !== FORMAT_VERSION) {
    return { ok: false, error: NOT_A_PACKAGE }
  }
  if (password.length === 0) {
    return { ok: false, error: PASSWORD_REQUIRED }
  }
  if (hasLoneSurrogate(password)) {
    return { ok: false, error: BROKEN_CHARACTER }
  }

  // A recognised v1 package from here on: damage reads the same as a wrong password
  const changed = { ok: false, error: WRONG_PASSWORD_OR_CHANGED } as const
  if (bytes.length < HEADER_LENGTH + TAG_LENGTH || bytes[3] !== KDF_PBKDF2_SHA256) {
    return changed
  }
  // Checked before any key derivation, so a huge count can't freeze the page
  const iterations = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4)
  if (iterations < 1 || iterations > MAX_ITERATIONS) {
    return changed
  }

  const header = bytes.slice(0, HEADER_LENGTH)
  const salt = bytes.slice(8, 24)
  const nonce = bytes.slice(24, HEADER_LENGTH)
  const ciphertext = bytes.slice(HEADER_LENGTH)

  const key = await deriveKey(password, salt, iterations)
  let plaintext: ArrayBuffer
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: nonce, additionalData: header },
      key,
      ciphertext,
    )
  } catch {
    return changed
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(plaintext)
    return { ok: true, value: text }
  } catch {
    // Only reachable if someone sealed non-UTF-8 bytes with the right key
    return changed
  }
}
