import { describe, expect, it } from 'vitest'
import { caesarEncrypt } from './classic'
import {
  ENGLISH_FREQUENCIES,
  LAB_BROKEN_CHARACTER,
  MIN_CRACK_LETTERS,
  NOT_BASE64,
  NOT_TEXT,
  crackCaesar,
  englishScore,
  letterCounts,
  runCipher,
} from './lab'

const SENTENCES = [
  'Meet me at the old bridge at 6. Bring the map.',
  'The quick brown fox jumps over the lazy dog',
  'I will call you tomorrow after work',
  'Can you send me the report before Friday evening please',
]

describe('runCipher', () => {
  it('encodes and decodes Caesar with the shift', () => {
    expect(runCipher('Caesar', 'encode', 'Hello, World!', 3)).toEqual({ ok: true, value: 'Khoor, Zruog!' })
    expect(runCipher('Caesar', 'decode', 'Khoor, Zruog!', 3)).toEqual({ ok: true, value: 'Hello, World!' })
  })

  it('reverses both ways, keeping emoji whole', () => {
    expect(runCipher('Reverse', 'encode', 'abc 😀', 3)).toEqual({ ok: true, value: '😀 cba' })
    expect(runCipher('Reverse', 'decode', '😀 cba', 3)).toEqual({ ok: true, value: 'abc 😀' })
  })

  it('round-trips Base64 with Unicode and emoji', () => {
    const encoded = runCipher('Base64', 'encode', 'Café 😀', 0)
    if (!encoded.ok) throw new Error(encoded.error)
    expect(encoded.value).toBe('Q2Fmw6kg8J+YgA==')
    expect(runCipher('Base64', 'decode', encoded.value, 0)).toEqual({ ok: true, value: 'Café 😀' })
  })

  it('ignores spaces and line breaks when decoding Base64', () => {
    expect(runCipher('Base64', 'decode', ' aGVs\nbG8=\r\n', 0)).toEqual({ ok: true, value: 'hello' })
  })

  it('handles empty text', () => {
    for (const cipher of ['Caesar', 'Reverse', 'Base64'] as const) {
      expect(runCipher(cipher, 'encode', '', 5)).toEqual({ ok: true, value: '' })
      expect(runCipher(cipher, 'decode', '', 5)).toEqual({ ok: true, value: '' })
    }
  })

  it.each(['aGVsbG8', 'aGVs*bG8=', 'hello world!'])('explains that %j is not Base64', (text) => {
    expect(runCipher('Base64', 'decode', text, 0)).toEqual({ ok: false, error: NOT_BASE64 })
  })

  it('explains Base64 that holds bytes, not text', () => {
    expect(runCipher('Base64', 'decode', '/w==', 0)).toEqual({ ok: false, error: NOT_TEXT })
  })

  it('refuses to Base64-encode half an emoji instead of changing it', () => {
    expect(runCipher('Base64', 'encode', 'a\uD83D', 0)).toEqual({ ok: false, error: LAB_BROKEN_CHARACTER })
  })

  it('passes half an emoji through Caesar and Reverse unchanged', () => {
    expect(runCipher('Caesar', 'encode', 'a\uD83D', 1)).toEqual({ ok: true, value: 'b\uD83D' })
    expect(runCipher('Reverse', 'encode', 'a\uD83D', 1)).toEqual({ ok: true, value: '\uD83Da' })
  })
})

describe('letterCounts', () => {
  it('counts a-z in either case and skips everything else', () => {
    const counts = letterCounts('AaB, z! é Ä 😀 9')
    expect(counts[0]).toBe(2)
    expect(counts[1]).toBe(1)
    expect(counts[25]).toBe(1)
    expect(counts.reduce((sum, n) => sum + n, 0)).toBe(4)
  })

  it('counts nothing in empty text', () => {
    expect(letterCounts('').every((n) => n === 0)).toBe(true)
  })
})

describe('englishScore', () => {
  it('uses frequencies that add up to 100%', () => {
    expect(ENGLISH_FREQUENCIES.length).toBe(26)
    expect(Math.abs(ENGLISH_FREQUENCIES.reduce((sum, n) => sum + n, 0) - 100) < 0.01).toBe(true)
  })

  it('scores English lower than shifted English', () => {
    for (const sentence of SENTENCES) {
      expect(englishScore(sentence) < englishScore(caesarEncrypt(sentence, 7))).toBe(true)
    }
  })

  it('is Infinity with no letters', () => {
    expect(englishScore('')).toBe(Infinity)
    expect(englishScore('123 !? 😀')).toBe(Infinity)
  })
})

describe('crackCaesar', () => {
  it.each(SENTENCES)('finds every one of the 25 shifts of %j', (sentence) => {
    for (let shift = 1; shift < 26; shift++) {
      const best = crackCaesar(caesarEncrypt(sentence, shift))[0]
      expect(best.shift).toBe(shift)
      expect(best.text).toBe(sentence)
    }
  })

  it('says shift 0 for text that was never shifted', () => {
    expect(crackCaesar(SENTENCES[0])[0].shift).toBe(0)
  })

  it('tries all 26 shifts, best first', () => {
    const guesses = crackCaesar(caesarEncrypt(SENTENCES[1], 11))
    expect(guesses.map((g) => g.shift).sort((a, b) => a - b)).toEqual(Array.from({ length: 26 }, (_, i) => i))
    expect(guesses.every((g, i) => i === 0 || guesses[i - 1].score <= g.score)).toBe(true)
  })

  it('returns nothing for text without letters', () => {
    expect(crackCaesar('')).toEqual([])
    expect(crackCaesar('2024-12-03 😀')).toEqual([])
  })

  it('can be wrong below MIN_CRACK_LETTERS letters (why the page warns)', () => {
    expect(letterCounts('Hello world').reduce((sum, n) => sum + n, 0) < MIN_CRACK_LETTERS).toBe(true)
    expect(crackCaesar(caesarEncrypt('Hello world', 3))[0].shift === 3).toBe(false)
  })
})