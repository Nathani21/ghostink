import { describe, expect, it } from 'vitest'
import {
  COVER_HAS_MESSAGE,
  COVER_NO_PLACE,
  COVER_REQUIRED,
  COVER_TOO_LONG,
  INCOMPLETE_IN_TEXT,
  MAX_COVER_LENGTH,
  MAX_INVISIBLE,
  MAX_TEXT_BYTES,
  NOT_SEALED,
  ONE,
  TOO_LONG_FOR_TEXT,
  ZERO,
  fromInvisible,
  hideInText,
  insertAt,
  revealFromText,
  toInvisible,
} from './invisible'
import { base64UrlToBytes, bytesToBase64Url, seal, unseal } from './seal'

const PASSWORD = 'correct horse battery'

async function sealedText(message: string): Promise<string> {
  const result = await seal(message, PASSWORD, { iterations: 1_000 })
  if (!result.ok) throw new Error(result.error)
  return result.value
}

function hidden(cover: string, sealed: string): string {
  const made = hideInText(cover, sealed)
  if (!made.ok) throw new Error(made.error)
  return made.value
}

const visible = (text: string) => text.replace(/[‌‍]/g, '')

/** A sealed message of exactly `bytes` bytes ("GI" then filler), for size limits. */
function fakeSealed(bytes: number): string {
  const raw = new Uint8Array(bytes).fill(0x41)
  raw[0] = 0x47
  raw[1] = 0x49
  return bytesToBase64Url(raw)
}

describe('toInvisible and fromInvisible', () => {
  it('writes each byte as 8 characters, most significant bit first', () => {
    expect(toInvisible(new Uint8Array([0b10100000]))).toBe(ONE + ZERO + ONE + ZERO + ZERO + ZERO + ZERO + ZERO)
  })

  it('round-trips every byte value', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i)
    expect(Array.from(fromInvisible(toInvisible(all)))).toEqual(Array.from(all))
  })

  it('gives nothing for nothing', () => {
    expect(toInvisible(new Uint8Array(0))).toBe('')
    expect(fromInvisible('').length).toBe(0)
  })

  it('refuses a run that is not whole bytes, or holds other characters', () => {
    expect(() => fromInvisible(ZERO.repeat(7))).toThrow('whole number')
    expect(() => fromInvisible(ZERO.repeat(7) + 'x')).toThrow('ZERO and ONE')
  })
})

describe('insertAt', () => {
  it.each([
    ['Lunch at noon?', 5],
    ['  Lunch at noon?', 7],
    ['Lunch\nat noon', 5],
    ['Hello', 5],
    ['Hello   ', 5],
    ['👋🏽 hi', 4],
    ['سلام دوست', 4],
    ['Hi\u200C there', 9],
    ['Hi\u200D\u200C  there\u200C  you', 17],
  ])('puts the run in %j at %i', (cover, at) => {
    expect(insertAt(cover)).toBe(at)
  })

  it.each(['Hi\u200C', 'Hi\u200D  ', 'Hi\u200C there\u200D'])('finds no clean place in %j', (cover) => {
    expect(insertAt(cover)).toBe(null)
  })
})

describe('hideInText', () => {
  it('keeps the visible text exactly, with the run after the first word', async () => {
    const cover = 'Lunch at noon? 🍜'
    const made = hidden(cover, await sealedText('Meet me at the old bridge at 6.'))
    expect(visible(made)).toBe(cover)
    expect(made.startsWith('Lunch' + ZERO) || made.startsWith('Lunch' + ONE)).toBe(true)
    expect(made.endsWith(' at noon? 🍜')).toBe(true)
  })

  it('adds 8 characters per byte, plus 32 for the length', async () => {
    const sealed = await sealedText('hi')
    const bytes = base64UrlToBytes(sealed)
    if (!bytes.ok) throw new Error(bytes.error)
    expect(hidden('Hello there', sealed).length - 'Hello there'.length).toBe((4 + bytes.value.length) * 8)
  })

  it.each(['', '   ', '\n\t'])('asks for text when given %j', async (cover) => {
    expect(hideInText(cover, await sealedText('hi'))).toEqual({ ok: false, error: COVER_REQUIRED })
  })

  it('accepts the longest cover and refuses one character more', async () => {
    const sealed = await sealedText('hi')
    expect(hideInText('a'.repeat(MAX_COVER_LENGTH), sealed).ok).toBe(true)
    expect(hideInText('a'.repeat(MAX_COVER_LENGTH + 1), sealed)).toEqual({ ok: false, error: COVER_TOO_LONG })
  })

  it('refuses text that already hides a message', async () => {
    const once = hidden('Lunch at noon?', await sealedText('one'))
    expect(hideInText(once, await sealedText('two'))).toEqual({ ok: false, error: COVER_HAS_MESSAGE })
  })

  it('keeps the zero-width characters ordinary text already has', async () => {
    const persian = 'می‌خواهم بروم' // "I want to go", with the usual U+200C inside the first word
    const made = hidden(persian, await sealedText('salaam'))
    expect(visible(made)).toBe(visible(persian))
    expect(made.startsWith('می‌خواهم')).toBe(true)
    const found = revealFromText(made)
    if (found === null || !found.ok) throw new Error('not found')
    expect(await unseal(found.value, PASSWORD)).toEqual({ ok: true, value: 'salaam' })
  })

  it('never puts the run next to a zero-width character the text already has', async () => {
    const sealed = await sealedText('hi')
    for (const cover of ['Hi\u200C there', 'Hi\u200D there', 'Hi \u200C']) {
      const made = hidden(cover, sealed)
      expect(visible(made)).toBe(visible(cover))
      expect(revealFromText(made)).toEqual({ ok: true, value: sealed })
    }
  })

  it('asks for another word when every place touches a zero-width character', async () => {
    expect(hideInText('Hi\u200C', await sealedText('hi'))).toEqual({ ok: false, error: COVER_NO_PLACE })
  })

  it.each(['not sealed', 'R0k', bytesToBase64Url(new Uint8Array(60))])('refuses %j, which is not a sealed message', (sealed) => {
    expect(hideInText('Lunch at noon?', sealed)).toEqual({ ok: false, error: NOT_SEALED })
  })

  it('fits the largest message and refuses one byte more', () => {
    const made = hideInText('Lunch at noon?', fakeSealed(MAX_TEXT_BYTES))
    expect(made.ok && made.value.length - 'Lunch at noon?'.length === MAX_INVISIBLE).toBe(true)
    expect(hideInText('Lunch at noon?', fakeSealed(MAX_TEXT_BYTES + 1))).toEqual({ ok: false, error: TOO_LONG_FOR_TEXT })
  })
})

describe('revealFromText', () => {
  it('finds and opens a hidden message, with Unicode and emoji', async () => {
    const message = 'Café at 6 ☕ — bring the map 🗺️'
    const made = hidden('See you later!', await sealedText(message))
    const found = revealFromText(made)
    if (found === null || !found.ok) throw new Error('not found')
    expect(await unseal(found.value, PASSWORD)).toEqual({ ok: true, value: message })
  })

  it('finds it after the text is copied into a longer message', async () => {
    const sealed = await sealedText('hi')
    const pasted = `Forwarded:\n> ${hidden('Lunch at noon?', sealed)}\nThanks!`
    expect(revealFromText(pasted)).toEqual({ ok: true, value: sealed })
  })

  it.each([
    'Just ordinary text',
    '',
    'می‌خواهم بروم',
    'family: 👨‍👩‍👧',
    ZERO.repeat(31),
  ])('finds nothing in %j', (text) => {
    expect(revealFromText(text)).toBe(null)
  })

  it('says the message is incomplete when the run was cut short or grew', async () => {
    const made = hidden('Lunch at noon?', await sealedText('hi'))
    const end = made.indexOf(' at noon?') // the run is from index 5 ("Lunch") to here
    expect(revealFromText(made.slice(0, 5 + 300) + made.slice(end))).toEqual({ ok: false, error: INCOMPLETE_IN_TEXT })
    expect(revealFromText(made.slice(0, end) + ZERO + made.slice(end))).toEqual({ ok: false, error: INCOMPLETE_IN_TEXT })
    expect(revealFromText('Lunch' + ZERO.repeat(32) + ' at noon?')).toEqual({ ok: false, error: INCOMPLETE_IN_TEXT })
  })

  it('still finds it when the visible text around it is edited', async () => {
    const sealed = await sealedText('hi')
    const made = hidden('Lunch at noon?', sealed)
    expect(revealFromText('Re: ' + made.replace('noon?', 'one instead.'))).toEqual({ ok: true, value: sealed })
  })

  it('says incomplete for a run with a right length but no sealed message inside', () => {
    const framed = new Uint8Array(4 + 60)
    new DataView(framed.buffer).setUint32(0, 60)
    expect(revealFromText('Lunch' + toInvisible(framed) + ' at noon?')).toEqual({ ok: false, error: INCOMPLETE_IN_TEXT })
  })

  it('a wrong password gives the same error as a changed character', async () => {
    const found = revealFromText(hidden('Lunch at noon?', await sealedText('hi')))
    if (found === null || !found.ok) throw new Error('not found')
    expect(await unseal(found.value, 'wrong password')).toEqual({ ok: false, error: 'Wrong password, or the message was changed' })
  })

  it('a changed character makes opening fail with the usual error', async () => {
    const made = hidden('Lunch at noon?', await sealedText('hi'))
    const at = made.indexOf(' at noon?') - 100
    const flipped = made.slice(0, at) + (made[at] === ZERO ? ONE : ZERO) + made.slice(at + 1)
    const found = revealFromText(flipped)
    if (found === null || !found.ok) throw new Error('not found')
    expect(await unseal(found.value, PASSWORD)).toEqual({ ok: false, error: 'Wrong password, or the message was changed' })
  })
})