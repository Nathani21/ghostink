/**
 * Checks for the Seal and Open forms, kept apart from the page so they can be tested.
 */

import type { Result } from './classic'

/** Below this many characters, the page suggests a longer password (it doesn't block). */
export const SHORT_PASSWORD_LENGTH = 12

export const MESSAGE_REQUIRED = 'Write a message to seal'
export const SEALED_REQUIRED = 'Paste a sealed message to open'
export const PASSWORD_REQUIRED = 'Enter a password'
export const PASSWORDS_DIFFER = "The passwords don't match"
export const SHORT_PASSWORD_HINT =
  'Short passwords can be guessed. Try 12 or more characters, or four random words.'

export type SealForm = { message: string; password: string; confirm: string }
export type OpenForm = { sealed: string; password: string }

/** Check the Seal form. The message is kept exactly as typed; only its emptiness is checked. */
export function checkSealForm(form: SealForm): Result<{ message: string; password: string }> {
  if (form.message.trim() === '') {
    return { ok: false, error: MESSAGE_REQUIRED }
  }
  if (form.password === '') {
    return { ok: false, error: PASSWORD_REQUIRED }
  }
  if (form.password !== form.confirm) {
    return { ok: false, error: PASSWORDS_DIFFER }
  }
  return { ok: true, value: { message: form.message, password: form.password } }
}

/** Check the Open form. */
export function checkOpenForm(form: OpenForm): Result<{ sealed: string; password: string }> {
  if (form.sealed.trim() === '') {
    return { ok: false, error: SEALED_REQUIRED }
  }
  if (form.password === '') {
    return { ok: false, error: PASSWORD_REQUIRED }
  }
  return { ok: true, value: { sealed: form.sealed, password: form.password } }
}

/**
 * A gentle hint for short passwords, or null. Counts characters, not UTF-16 units,
 * so an emoji counts as one.
 */
export function passwordHint(password: string): string | null {
  const length = Array.from(password).length
  if (length === 0 || length >= SHORT_PASSWORD_LENGTH) {
    return null
  }
  return SHORT_PASSWORD_HINT
}
