import { describe, expect, it } from 'vitest'
import {
  base64Decode,
  base64Encode,
  base64ToBytes,
  caesarDecrypt,
  caesarEncrypt,
  hasLoneSurrogate,
  isClassicAlgorithm,
  makePackage,
  openPackage,
  reverseText,
} from './classic'
import type { ClassicAlgorithm } from './classic'

/** Build a package from any JSON value, like the Python tests' make_package. */
function rawPackage(payload: unknown): string {
  return base64Encode(JSON.stringify(payload))
}

describe('caesarEncrypt', () => {
  it('shifts letters', () => {
    expect(caesarEncrypt('abc', 3)).toBe('def')
  })

  it('wraps around the alphabet', () => {
    expect(caesarEncrypt('xyz', 3)).toBe('abc')
  })

  it('keeps case and leaves non-letters alone', () => {
    expect(caesarEncrypt('Hello, World! 123', 5)).toBe('Mjqqt, Btwqi! 123')
  })

  it('handles negative and large shifts', () => {
    expect(caesarEncrypt('abc', -1)).toBe('zab')
    expect(caesarEncrypt('abc', 29)).toBe(caesarEncrypt('abc', 3))
    expect(caesarEncrypt('abc', -27)).toBe('zab')
  })

  it('leaves accented letters and emoji alone', () => {
    expect(caesarEncrypt('Café 😀', 3)).toBe('Fdié 😀')
  })

  it('returns an empty string unchanged', () => {
    expect(caesarEncrypt('', 3)).toBe('')
  })

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])('rejects shift %s', (shift) => {
    expect(() => caesarEncrypt('abc', shift)).toThrow('whole number')
  })

  it.each([0, 1, 3, 13, 25, -7, 100])('round-trips with shift %i', (shift) => {
    const message = 'Café, Hello World! 123 😀'
    expect(caesarDecrypt(caesarEncrypt(message, shift), shift)).toBe(message)
  })
})

describe('reverseText', () => {
  it('reverses text', () => {
    expect(reverseText('abc')).toBe('cba')
  })

  it('returns an empty string unchanged', () => {
    expect(reverseText('')).toBe('')
  })

  it('keeps emoji in one piece', () => {
    expect(reverseText('a😀b')).toBe('b😀a')
  })

  it('round-trips', () => {
    expect(reverseText(reverseText('Hello, World!'))).toBe('Hello, World!')
  })
})

describe('base64', () => {
  it('matches a known value', () => {
    expect(base64Encode('hello')).toBe('aGVsbG8=')
  })

  it('round-trips Unicode and emoji', () => {
    expect(base64Decode(base64Encode('Café 😀'))).toEqual({ ok: true, value: 'Café 😀' })
  })

  it('round-trips an empty string', () => {
    expect(base64Encode('')).toBe('')
    expect(base64Decode('')).toEqual({ ok: true, value: '' })
  })

  it('keeps a leading byte order mark', () => {
    expect(base64Decode(base64Encode('﻿hi'))).toEqual({ ok: true, value: '﻿hi' })
  })

  it.each(['abc', 'aGVsbG8', 'aGVs bG8=', 'aGVsbG8=\n', 'aGVs*bG8=', 'aGVsbG8==='])(
    'rejects invalid Base64 %j',
    (text) => {
      expect(base64ToBytes(text).ok).toBe(false)
      expect(base64Decode(text).ok).toBe(false)
    },
  )

  it.each(['\uD800', 'a\uDE00b', '😀\uD800'])('refuses to encode %j, which has half an emoji', (text) => {
    expect(() => base64Encode(text)).toThrow('lone surrogate')
  })

  it('rejects bytes that are not UTF-8', () => {
    // "/w==" decodes to the single byte 0xFF
    expect(base64Decode('/w==')).toEqual({ ok: false, error: 'Not valid UTF-8 text' })
  })
})

describe('isClassicAlgorithm', () => {
  it('accepts the three names and nothing else', () => {
    expect(isClassicAlgorithm('Caesar')).toBe(true)
    expect(isClassicAlgorithm('Reverse')).toBe(true)
    expect(isClassicAlgorithm('Base64')).toBe(true)
    expect(isClassicAlgorithm('caesar')).toBe(false)
    expect(isClassicAlgorithm('ROT47')).toBe(false)
    expect(isClassicAlgorithm(undefined)).toBe(false)
  })
})

describe('makePackage and openPackage', () => {
  const cases: [ClassicAlgorithm, number | undefined][] = [
    ['Caesar', 3],
    ['Caesar', -7],
    ['Reverse', undefined],
    ['Base64', undefined],
  ]

  it.each(cases)('round-trips %s (shift %s)', (algorithm, shift) => {
    const message = 'Café, Hello 123! 😀'
    const opened = openPackage(makePackage(message, algorithm, shift))
    expect(opened).toEqual({
      ok: true,
      value: { text: message, algorithm, shift: shift ?? null },
    })
  })

  it('needs a shift for Caesar', () => {
    expect(() => makePackage('hi', 'Caesar')).toThrow('shift')
  })

  it('ignores whitespace around a pasted package', () => {
    const opened = openPackage(`  ${makePackage('hi', 'Reverse')}\n`)
    expect(opened).toEqual({ ok: true, value: { text: 'hi', algorithm: 'Reverse', shift: null } })
  })
})

describe('openPackage with packages made by the Python app (v1.1)', () => {
  it('opens the package from the old README screenshot', () => {
    const fromPython =
      'eyJtc2ciOiAiS2hvb3IgaXVycCBQaHZ2ZGpoIEhxZnVic3dydSIsICJtZXRhIjogeyJhbGciOiAiQ2Flc2FyIiwgInNoaWZ0IjogM319'
    expect(openPackage(fromPython)).toEqual({
      ok: true,
      value: { text: 'Hello from Message Encryptor', algorithm: 'Caesar', shift: 3 },
    })
  })

  // Python escapes non-ASCII as \uXXXX (emoji as two escapes); these must still open
  const unicodeCases: [ClassicAlgorithm, string, number | null][] = [
    [
      'Base64',
      'eyJtc2ciOiAiUTJGbXc2a2c4SitZZ0NCdVljT3ZkbVU9IiwgIm1ldGEiOiB7ImFsZyI6ICJCYXNlNjQifX0=',
      null,
    ],
    [
      'Reverse',
      'eyJtc2ciOiAiZXZcdTAwZWZhbiBcdWQ4M2RcdWRlMDAgXHUwMGU5ZmFDIiwgIm1ldGEiOiB7ImFsZyI6ICJSZXZlcnNlIn19',
      null,
    ],
    [
      'Caesar',
      'eyJtc2ciOiAiVnR5XHUwMGU5IFx1ZDgzZFx1ZGUwMCBndFx1MDBlZm94IiwgIm1ldGEiOiB7ImFsZyI6ICJDYWVzYXIiLCAic2hpZnQiOiAtN319',
      -7,
    ],
  ]

  it.each(unicodeCases)('opens a %s package with Unicode', (algorithm, fromPython, shift) => {
    expect(openPackage(fromPython)).toEqual({
      ok: true,
      value: { text: 'Café 😀 naïve', algorithm, shift },
    })
  })
})

describe('openPackage rejects bad packages', () => {
  const notValid = { ok: false, error: 'This is not a valid package' }

  it('rejects text that is not a package', () => {
    expect(openPackage('not a package')).toEqual(notValid)
  })

  it('rejects an empty string', () => {
    expect(openPackage('')).toEqual(notValid)
  })

  it('rejects Base64 that is not JSON', () => {
    expect(openPackage(base64Encode('hello'))).toEqual(notValid)
  })

  const badPayloads: [string, unknown][] = [
    ['a missing msg', { meta: { alg: 'Reverse' } }],
    ['a non-string msg', { msg: 123, meta: { alg: 'Reverse' } }],
    ['meta that is a list', { msg: 'abc', meta: ['x'] }],
    ['meta that is null', { msg: 'abc', meta: null }],
    ['a list instead of an object', ['abc']],
    ['null', null],
    ['a missing algorithm', { msg: 'abc', meta: {} }],
    ['a missing meta', { msg: 'abc' }],
    ['a number as the algorithm', { msg: 'abc', meta: { alg: 3 } }],
    // String() on this object throws, so it must be rejected before formatting the error
    ['an algorithm object that cannot become text', { msg: 'abc', meta: { alg: { toString: null } } }],
  ]

  it.each(badPayloads)('rejects %s', (_label, payload) => {
    expect(openPackage(rawPackage(payload))).toEqual(notValid)
  })

  it('rejects an unknown algorithm', () => {
    expect(openPackage(rawPackage({ msg: 'abc', meta: { alg: 'ROT47' } }))).toEqual({
      ok: false,
      error: 'Unknown algorithm in package: ROT47',
    })
  })

  it.each(['x', '3', 1.5, null])('rejects Caesar shift %j', (shift) => {
    expect(openPackage(rawPackage({ msg: 'abc', meta: { alg: 'Caesar', shift } }))).toEqual({
      ok: false,
      error: 'Package has an invalid Caesar shift',
    })
  })

  it('rejects a Base64 message that will not decode', () => {
    expect(openPackage(rawPackage({ msg: 'abc', meta: { alg: 'Base64' } }))).toEqual({
      ok: false,
      error: 'Package says Base64 but its message would not decode',
    })
  })

  it('opens a Caesar package without a shift as shift 0, like the Python app', () => {
    expect(openPackage(rawPackage({ msg: 'abc', meta: { alg: 'Caesar' } }))).toEqual({
      ok: true,
      value: { text: 'abc', algorithm: 'Caesar', shift: 0 },
    })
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