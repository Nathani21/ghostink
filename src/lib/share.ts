/**
 * Share links: a link that opens ghostink with a sealed message already filled in.
 *
 * The sealed message goes after the "#" (the fragment). Browsers never send the
 * fragment to the server, so the site's host never sees it. The password is never
 * part of the link.
 */

import type { Result } from './classic'

/** What a share link's fragment starts with, e.g. "#open=R0kB…". */
export const SHARE_PREFIX = '#open='

/** Longer than any sensible message; stops a huge link from filling the page. */
export const MAX_SHARED_LENGTH = 100_000

export const DAMAGED_LINK = "This link is damaged: it doesn't contain a whole sealed message."
export const TOO_LONG_FOR_LINK = 'This message is too long for a share link or QR code. Copy the text instead.'

const BASE64URL = /^[A-Za-z0-9_-]+$/

/**
 * Build a share link for a sealed message, e.g. "https://example.app/#open=R0kB…".
 * `origin` is the site's origin without a trailing slash (`location.origin`).
 * Fails for a sealed message over MAX_SHARED_LENGTH (a very long message), and
 * throws RangeError if `sealed` isn't Base64url text, which `seal()` always produces.
 */
export function makeShareLink(origin: string, sealed: string): Result<string> {
  if (!BASE64URL.test(sealed)) {
    throw new RangeError('Only a sealed message can go in a share link')
  }
  if (sealed.length > MAX_SHARED_LENGTH) {
    return { ok: false, error: TOO_LONG_FOR_LINK }
  }
  return { ok: true, value: `${origin}/${SHARE_PREFIX}${sealed}` }
}

/**
 * Read the sealed message from a page's fragment (`location.hash`).
 * Returns null when the fragment isn't a share link at all, and an error when it
 * is one but the message part is missing, cut short or has stray characters.
 */
export function readSharedPackage(hash: string): Result<string> | null {
  if (!hash.startsWith(SHARE_PREFIX)) {
    return null
  }
  const sealed = hash.slice(SHARE_PREFIX.length)
  if (sealed.length === 0 || sealed.length > MAX_SHARED_LENGTH || !BASE64URL.test(sealed)) {
    return { ok: false, error: DAMAGED_LINK }
  }
  return { ok: true, value: sealed }
}
