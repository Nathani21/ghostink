import { describe, expect, it } from 'vitest'
import {
  MESSAGE_REQUIRED,
  PASSWORDS_DIFFER,
  PASSWORD_REQUIRED,
  SEALED_REQUIRED,
  SHORT_PASSWORD_HINT,
  checkOpenForm,
  checkSealForm,
  passwordHint,
} from './forms'

describe('checkSealForm', () => {
  it('accepts a message and matching passwords', () => {
    expect(checkSealForm({ message: 'Meet at 5', password: 'pw', confirm: 'pw' })).toEqual({
      ok: true,
      value: { message: 'Meet at 5', password: 'pw' },
    })
  })

  it('keeps the message exactly as typed, spaces and new lines included', () => {
    const message = '  line one\nline two  \n'
    expect(checkSealForm({ message, password: 'pw', confirm: 'pw' })).toEqual({
      ok: true,
      value: { message, password: 'pw' },
    })
  })

  it.each(['', '   ', '\n\t '])('asks for a message when it is %j', (message) => {
    expect(checkSealForm({ message, password: 'pw', confirm: 'pw' })).toEqual({
      ok: false,
      error: MESSAGE_REQUIRED,
    })
  })

  it('asks for a password', () => {
    expect(checkSealForm({ message: 'hi', password: '', confirm: '' })).toEqual({
      ok: false,
      error: PASSWORD_REQUIRED,
    })
  })

  it('checks the message before the password', () => {
    expect(checkSealForm({ message: '', password: '', confirm: '' })).toEqual({
      ok: false,
      error: MESSAGE_REQUIRED,
    })
  })

  it.each([
    ['a typo', 'correct horse', 'correct hrose'],
    ['different case', 'Password', 'password'],
    ['an empty confirmation', 'pw', ''],
    ['a trailing space', 'pw', 'pw '],
  ])('rejects passwords that differ by %s', (_label, password, confirm) => {
    expect(checkSealForm({ message: 'hi', password, confirm })).toEqual({
      ok: false,
      error: PASSWORDS_DIFFER,
    })
  })
})

describe('checkOpenForm', () => {
  it('accepts a sealed message and a password', () => {
    expect(checkOpenForm({ sealed: 'R0kB', password: 'pw' })).toEqual({
      ok: true,
      value: { sealed: 'R0kB', password: 'pw' },
    })
  })

  it.each(['', '  \n'])('asks for a sealed message when it is %j', (sealed) => {
    expect(checkOpenForm({ sealed, password: 'pw' })).toEqual({ ok: false, error: SEALED_REQUIRED })
  })

  it('asks for a password', () => {
    expect(checkOpenForm({ sealed: 'R0kB', password: '' })).toEqual({
      ok: false,
      error: PASSWORD_REQUIRED,
    })
  })
})

describe('passwordHint', () => {
  it('says nothing for an empty password', () => {
    expect(passwordHint('')).toBe(null)
  })

  it.each(['a', 'short', '11 chars ok'])('suggests a longer password for %j', (password) => {
    expect(passwordHint(password)).toBe(SHORT_PASSWORD_HINT)
  })

  it.each(['twelve chars', 'correct horse battery staple'])('says nothing for %j', (password) => {
    expect(passwordHint(password)).toBe(null)
  })

  it('counts an emoji as one character', () => {
    expect(passwordHint('😀'.repeat(11))).toBe(SHORT_PASSWORD_HINT)
    expect(passwordHint('😀'.repeat(12))).toBe(null)
  })
})
