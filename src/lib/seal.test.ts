import { describe, expect, it } from 'vitest'
import { base64Encode, makePackage } from './classic'
import {
  BROKEN_CHARACTER,
  DEFAULT_ITERATIONS,
  MAX_ITERATIONS,
  NEWER_VERSION,
  NOT_A_PACKAGE,
  PASSWORD_REQUIRED,
  WRONG_PASSWORD_OR_CHANGED,
  base64UrlToBytes,
  bytesToBase64Url,
  hasLoneSurrogate,
  seal,
  unseal,
} from './seal'
import type { RandomBytes, SealOptions } from './seal'

// Real sealing uses 600,000 iterations; most tests use fewer to stay fast
const FAST = { iterations: 1_000 }

/** Fills every requested buffer with 1, 2, 3, ... so packages are repeatable. */
function countingBytes(): RandomBytes {
  let next = 1
  return (length) => {
    const bytes = new Uint8Array(length)
    for (let i = 0; i < length; i++) {
      bytes[i] = next++ % 256
    }
    return bytes
  }
}

async function sealOk(message: string, password: string, options: SealOptions = FAST): Promise<string> {
  const sealed = await seal(message, password, options)
  if (!sealed.ok) {
    throw new Error(sealed.error)
  }
  return sealed.value
}

function toBytes(packageText: string): Uint8Array<ArrayBuffer> {
  const bytes = base64UrlToBytes(packageText)
  if (!bytes.ok) {
    throw new Error(bytes.error)
  }
  return bytes.value
}

describe('base64url', () => {
  it('round-trips every byte value', () => {
    const all = new Uint8Array(256)
    for (let i = 0; i < 256; i++) {
      all[i] = i
    }
    expect(Array.from(toBytes(bytesToBase64Url(all)))).toEqual(Array.from(all))
  })

  it('uses - and _ and no padding', () => {
    expect(bytesToBase64Url(new Uint8Array([0xfb, 0xff]))).toBe('-_8')
  })

  it.each(['a+b', 'a/b', 'abc=', 'ab cd', 'a', 'abcde'])('rejects %j', (text) => {
    expect(base64UrlToBytes(text).ok).toBe(false)
  })
})

describe('seal and unseal', () => {
  it.each([
    ['plain text', 'Meet at 5'],
    ['Unicode and emoji', 'Café naïve 😀 👨‍👩‍👧 مرحبا 你好'],
    ['an empty message', ''],
    ['a leading byte order mark', '﻿hi'],
    ['a long message', 'x'.repeat(100_000)],
  ])('round-trips %s', async (_label, message) => {
    const sealed = await sealOk(message, 'correct horse')
    expect(await unseal(sealed, 'correct horse')).toEqual({ ok: true, value: message })
  })

  it('works with the default 600,000 iterations', async () => {
    expect(DEFAULT_ITERATIONS).toBe(600_000)
    const sealed = await sealOk('default strength', 'pw', {})
    expect(new DataView(toBytes(sealed).buffer).getUint32(4)).toBe(600_000)
    expect(await unseal(sealed, 'pw')).toEqual({ ok: true, value: 'default strength' })
  })

  it('gives a different package each time for the same message and password', async () => {
    const first = await sealOk('same', 'pw')
    const second = await sealOk('same', 'pw')
    expect(first === second).toBe(false)
  })

  it('accepts a password with accents typed either way', async () => {
    const composed = 'café' // é as one character
    const decomposed = 'café' // e plus a combining accent
    const sealed = await sealOk('hi', composed)
    expect(await unseal(sealed, decomposed)).toEqual({ ok: true, value: 'hi' })
  })

  it('ignores whitespace around a pasted package', async () => {
    const sealed = await sealOk('hi', 'pw')
    expect(await unseal(`  ${sealed}\n`, 'pw')).toEqual({ ok: true, value: 'hi' })
  })

  it('keeps the format stable (fixed salt and nonce)', async () => {
    const sealed = await sealOk('hello', 'pw', { iterations: 1_000, randomBytes: countingBytes() })
    expect(sealed).toBe(GOLDEN_PACKAGE)
    expect(await unseal(GOLDEN_PACKAGE, 'pw')).toEqual({ ok: true, value: 'hello' })
  })

  it('writes the header fields in order', async () => {
    const bytes = toBytes(await sealOk('hello', 'pw', { iterations: 1_000, randomBytes: countingBytes() }))
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x47, 0x49, 1, 1]) // "GI", version 1, PBKDF2
    expect(new DataView(bytes.buffer).getUint32(4)).toBe(1_000)
    expect(Array.from(bytes.slice(8, 24))).toEqual(Array.from({ length: 16 }, (_, i) => i + 1)) // salt
    expect(Array.from(bytes.slice(24, 36))).toEqual(Array.from({ length: 12 }, (_, i) => i + 17)) // nonce
    expect(bytes.length).toBe(36 + 5 + 16) // header + "hello" + tag
  })
})

describe('hasLoneSurrogate', () => {
  it.each(['', 'plain', 'Café', '😀', 'a😀b👨‍👩‍👧'])('accepts %j', (text) => {
    expect(hasLoneSurrogate(text)).toBe(false)
  })

  it.each(['\uD800', '\uDC00', 'a\uD83Db', 'a\uDE00b', '\uDE00\uD83D', '😀\uD800'])(
    'finds the lone surrogate in %j',
    (text) => {
      expect(hasLoneSurrogate(text)).toBe(true)
    },
  )
})

describe('seal rejects bad input', () => {
  it('needs a password', async () => {
    expect(await seal('hi', '', FAST)).toEqual({ ok: false, error: PASSWORD_REQUIRED })
  })

  // TextEncoder would quietly turn these into U+FFFD, so the message would not survive
  it.each(['\uD800', 'abc\uDC00', 'x\uD83D'])('refuses a message with a lone surrogate %j', async (message) => {
    expect(await seal(message, 'pw', FAST)).toEqual({ ok: false, error: BROKEN_CHARACTER })
  })

  it('refuses a password with a lone surrogate', async () => {
    expect(await seal('hi', 'pw\uD800', FAST)).toEqual({ ok: false, error: BROKEN_CHARACTER })
  })

  it.each([0, -1, 1.5, MAX_ITERATIONS + 1, Number.NaN])('throws for iterations %s', async (iterations) => {
    await expect(seal('hi', 'pw', { iterations })).rejects.toThrow('Iterations')
  })

  it('throws if randomBytes returns the wrong length', async () => {
    const short: RandomBytes = () => new Uint8Array(4)
    await expect(seal('hi', 'pw', { ...FAST, randomBytes: short })).rejects.toThrow('randomBytes')
  })
})

describe('unseal rejects wrong passwords and changed packages', () => {
  it('rejects a wrong password', async () => {
    const sealed = await sealOk('secret', 'right')
    expect(await unseal(sealed, 'wrong')).toEqual({ ok: false, error: WRONG_PASSWORD_OR_CHANGED })
  })

  it('rejects a password that differs only in case', async () => {
    const sealed = await sealOk('secret', 'Password')
    expect(await unseal(sealed, 'password')).toEqual({ ok: false, error: WRONG_PASSWORD_OR_CHANGED })
  })

  it('refuses a password with a lone surrogate instead of treating it as U+FFFD', async () => {
    // Without the check, "\uD800" and "\uFFFD" would encode to the same bytes and open this
    const sealed = await sealOk('secret', '\uFFFD')
    expect(await unseal(sealed, '\uD800')).toEqual({ ok: false, error: BROKEN_CHARACTER })
  })

  it('asks for a password when it is empty', async () => {
    const sealed = await sealOk('secret', 'pw')
    expect(await unseal(sealed, '')).toEqual({ ok: false, error: PASSWORD_REQUIRED })
  })

  it('fails when any single byte is changed', async () => {
    const original = toBytes(await sealOk('hello', 'pw'))
    for (let i = 0; i < original.length; i++) {
      const changed = original.slice()
      changed[i] ^= 0x01
      const result = await unseal(bytesToBase64Url(changed), 'pw')
      if (i < 3) {
        // "GI" or the version byte changed: no longer recognisable as a v1 package
        expect(result).toEqual({ ok: false, error: NOT_A_PACKAGE })
      } else {
        expect(result).toEqual({ ok: false, error: WRONG_PASSWORD_OR_CHANGED })
      }
    }
  })

  it('gives the same error for a changed ciphertext as for a wrong password', async () => {
    const changed = toBytes(await sealOk('hello', 'pw'))
    changed[40] ^= 0x01
    expect(await unseal(bytesToBase64Url(changed), 'pw')).toEqual({
      ok: false,
      error: WRONG_PASSWORD_OR_CHANGED,
    })
  })

  it('fails for every shorter version of a package', async () => {
    const original = toBytes(await sealOk('hello', 'pw'))
    for (let length = 0; length < original.length; length++) {
      const result = await unseal(bytesToBase64Url(original.slice(0, length)), 'pw')
      // Once "GI" and the version are there, a cut-off package reads as changed
      const error = length < 3 ? NOT_A_PACKAGE : WRONG_PASSWORD_OR_CHANGED
      expect(result).toEqual({ ok: false, error })
    }
  })
})

describe('unseal rejects things that are not packages', () => {
  async function headerWith(changes: Record<number, number>): Promise<string> {
    const bytes = toBytes(await sealOk('hello', 'pw'))
    for (const [index, value] of Object.entries(changes)) {
      bytes[Number(index)] = value
    }
    return bytesToBase64Url(bytes)
  }

  it.each([
    ['an empty string', ''],
    ['random text', 'not a package'],
    ['standard Base64 with + and /', 'R0kB+/+/'],
    ['a classic package from the old app', makePackage('hi', 'Reverse')],
    ['Base64 of plain text', base64Encode('hello there')],
  ])('rejects %s', async (_label, text) => {
    expect(await unseal(text, 'pw')).toEqual({ ok: false, error: NOT_A_PACKAGE })
  })

  it('says when a package comes from a newer version', async () => {
    expect(await unseal(await headerWith({ 2: 2 }), 'pw')).toEqual({ ok: false, error: NEWER_VERSION })
  })

  it('rejects version 0 as not a package', async () => {
    expect(await unseal(await headerWith({ 2: 0 }), 'pw')).toEqual({ ok: false, error: NOT_A_PACKAGE })
  })

  // A damaged v1 header gives the same error as a wrong password
  const damagedHeaders: [string, Record<number, number>][] = [
    ['an unknown key derivation', { 3: 2 }],
    ['zero iterations', { 4: 0, 5: 0, 6: 0, 7: 0 }],
    ['too many iterations', { 4: 0xff, 5: 0xff, 6: 0xff, 7: 0xff }],
  ]

  it.each(damagedHeaders)('treats %s as changed', async (_label, changes) => {
    expect(await unseal(await headerWith(changes), 'pw')).toEqual({
      ok: false,
      error: WRONG_PASSWORD_OR_CHANGED,
    })
  })
})

// Sealed "hello" with password "pw", 1,000 iterations, salt bytes 1-16 and nonce bytes 17-28.
// If this test fails, the package format changed: old packages would stop opening.
const GOLDEN_PACKAGE = 'R0kBAQAAA-gBAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscSv7AKCDL6EPMpzv6StXS97OQNkvC'
