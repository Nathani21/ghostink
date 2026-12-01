import { describe, expect, it } from 'vitest'
import { DAMAGED_LINK, MAX_SHARED_LENGTH, SHARE_PREFIX, makeShareLink, readSharedPackage } from './share'

// The README's demo message (sealed with the real 600,000 rounds)
const DEMO =
  'R0kBAQAJJ8B3gNRF1p5SEBE4_UJEqpQ4mKmqqe8UYRv7BKMXdGs2eukaxAA0NAl593aWeM1SjfvfJqTTHkQXU_3jerndNOYAd_jLktTFiP7IHVuJCaGLob_gVzvz4pN-xzc'

describe('makeShareLink', () => {
  it('puts the sealed message after #open=', () => {
    expect(makeShareLink('https://ghostink-nathani.vercel.app', DEMO)).toBe(
      `https://ghostink-nathani.vercel.app/#open=${DEMO}`,
    )
  })

  it('works on a local dev server too', () => {
    expect(makeShareLink('http://localhost:5173', 'R0kB')).toBe('http://localhost:5173/#open=R0kB')
  })

  it.each(['', 'has space', 'a+b/c=', 'R0kB#x', 'émoji'])('refuses %j', (sealed) => {
    expect(() => makeShareLink('https://x.app', sealed)).toThrow('sealed message')
  })

  it('refuses a message longer than the limit', () => {
    expect(() => makeShareLink('https://x.app', 'A'.repeat(MAX_SHARED_LENGTH + 1))).toThrow('sealed message')
  })
})

describe('readSharedPackage', () => {
  it.each(['', '#', '#seal', '#open', '#opened', '#open-R0kB', '#seal=R0kB'])('ignores %j (not a share link)', (hash) => {
    expect(readSharedPackage(hash)).toBe(null)
  })

  it('reads the sealed message back from a link it made', () => {
    const link = new URL(makeShareLink('https://ghostink-nathani.vercel.app', DEMO))
    expect(readSharedPackage(link.hash)).toEqual({ ok: true, value: DEMO })
  })

  it('accepts the longest allowed message', () => {
    const sealed = 'A'.repeat(MAX_SHARED_LENGTH)
    expect(readSharedPackage(SHARE_PREFIX + sealed)).toEqual({ ok: true, value: sealed })
  })

  const damaged: [string, string][] = [
    ['an empty message', '#open='],
    ['a stray +', '#open=R0kB+AQ'],
    ['a space', '#open=R0kB AQ'],
    ['a percent-encoded character', '#open=R0kB%20AQ'],
    ['a second #', '#open=R0kB#AQ'],
    ['a message over the limit', SHARE_PREFIX + 'A'.repeat(MAX_SHARED_LENGTH + 1)],
  ]

  it.each(damaged)('reports a damaged link with %s', (_label, hash) => {
    expect(readSharedPackage(hash)).toEqual({ ok: false, error: DAMAGED_LINK })
  })
})
