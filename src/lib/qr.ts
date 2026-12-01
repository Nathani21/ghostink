/**
 * Turn text into a QR code grid with the `qrcode` library.
 *
 * Only this file touches the library; drawing lives in `qr-image.ts`.
 * The page loads this module on demand, so the library isn't in the first download.
 */

import QRCode from 'qrcode'
import type { Result } from './classic'
import type { QrGrid } from './qr-image'

export const QR_TOO_LONG = 'This message is too long for a QR code. Copy the link or the text instead.'

/**
 * The QR code for `text` at error correction level M (about 15% of the code can be
 * damaged and it still scans). Fails when the text is too long for any QR code size.
 * Throws RangeError for empty text (the page only ever passes a share link).
 */
export function makeQrGrid(text: string): Result<QrGrid> {
  if (text === '') {
    throw new RangeError('A QR code needs some text')
  }
  let modules
  try {
    modules = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules
  } catch {
    // The library throws when the data doesn't fit in the largest QR code (version 40)
    return { ok: false, error: QR_TOO_LONG }
  }
  const { size, data } = modules
  return {
    ok: true,
    value: { size, dark: (row, col) => data[row * size + col] !== 0 },
  }
}
