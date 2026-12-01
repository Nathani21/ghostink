/**
 * Read and write PNG files byte by byte, with the browser's built-in
 * CompressionStream / DecompressionStream for the zlib part.
 *
 * Why not canvas: canvas pixel reads are noisy in Brave (always), Firefox private
 * windows and Chrome Incognito, which would destroy hidden bits. These functions
 * see the exact pixels in the file.
 *
 * Reads 8-bit RGB and RGBA PNGs without interlacing (what ghostink writes, and
 * what most tools write for photos and screenshots). Writes 8-bit RGB.
 */

import type { Result } from './classic'
import { crc32 } from './qr-image'

/** Pixels as RGB, 3 bytes per pixel, row by row. */
export type RgbImage = { width: number; height: number; rgb: Uint8Array<ArrayBuffer> }

/** Images larger than this are refused, so a huge file can't exhaust memory. */
export const MAX_PIXELS = 40_000_000

export const NOT_PNG = "This isn't a PNG file."
export const DAMAGED_PNG = 'This PNG file is damaged.'
export const UNSUPPORTED_PNG = "ghostink can't read this kind of PNG. It needs a standard 8-bit colour PNG."
export const TOO_LARGE = 'This image is too large (over 40 megapixels).'

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const COLOR_RGB = 2
const COLOR_RGBA = 6

/** Read a whole stream, stopping with null as soon as it passes `limit` bytes. */
async function readAll(stream: ReadableStream<Uint8Array<ArrayBuffer>>, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    total += value.length
    if (total > limit) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

/**
 * Compressed data goes into the decompressor this many bytes at a time. Deflate
 * expands by at most about 1,032 times, so one slice can't produce more than ~4 MB
 * before the size check sees it.
 */
export const INFLATE_SLICE = 4096

/**
 * Decompress zlib data, stopping with null once the output passes `limit` bytes.
 * The input is written in small slices, each waiting for the reader to catch up
 * (backpressure), so a "zip bomb" is stopped early instead of being expanded whole.
 * Throws if the data isn't valid zlib.
 */
export async function inflateLimited(
  data: Uint8Array<ArrayBuffer>,
  limit: number,
  sliceSize = INFLATE_SLICE,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const decompressor = new DecompressionStream('deflate')
  const writer = decompressor.writable.getWriter()
  const feeding = (async () => {
    for (let at = 0; at < data.length; at += sliceSize) {
      await writer.write(data.subarray(at, at + sliceSize))
    }
    await writer.close()
  })()
  // Stopping early cancels the stream, which makes the remaining writes fail: expected.
  // Bad data shows up through the reader below, so the writer's error isn't needed here.
  feeding.catch(() => {})
  return readAll(decompressor.readable, limit)
}

function streamOf(bytes: Uint8Array<ArrayBuffer>): ReadableStream<BufferSource> {
  return new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

/** Paeth predictor from the PNG specification. */
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) {
    return a
  }
  return pb <= pc ? b : c
}

/**
 * Decode a PNG file to RGB pixels. Checks every chunk's CRC, refuses images over
 * MAX_PIXELS before decompressing, and stops decompressing past the expected size.
 * Alpha is dropped (ghostink only uses the colour channels).
 */
export async function decodePng(file: Uint8Array): Promise<Result<RgbImage>> {
  if (file.length < 8 || SIGNATURE.some((byte, i) => file[i] !== byte)) {
    return { ok: false, error: NOT_PNG }
  }
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  let at = 8
  let width = 0
  let height = 0
  let channels = 0
  let sawHeader = false
  let sawEnd = false
  const idat: Uint8Array[] = []

  while (at < file.length) {
    if (at + 12 > file.length) {
      return { ok: false, error: DAMAGED_PNG }
    }
    const length = view.getUint32(at)
    if (length > file.length - at - 12) {
      return { ok: false, error: DAMAGED_PNG }
    }
    const typeAndData = file.subarray(at + 4, at + 8 + length)
    if (view.getUint32(at + 8 + length) !== crc32(typeAndData)) {
      return { ok: false, error: DAMAGED_PNG }
    }
    const type = String.fromCharCode(file[at + 4], file[at + 5], file[at + 6], file[at + 7])
    const data = file.subarray(at + 8, at + 8 + length)

    if (!sawHeader) {
      if (type !== 'IHDR' || length !== 13) {
        return { ok: false, error: DAMAGED_PNG }
      }
      sawHeader = true
      width = view.getUint32(at + 8)
      height = view.getUint32(at + 12)
      const [bitDepth, colorType, compression, filter, interlace] = data.subarray(8, 13)
      if (width === 0 || height === 0 || compression !== 0 || filter !== 0) {
        return { ok: false, error: DAMAGED_PNG }
      }
      if (bitDepth !== 8 || (colorType !== COLOR_RGB && colorType !== COLOR_RGBA) || interlace !== 0) {
        return { ok: false, error: UNSUPPORTED_PNG }
      }
      if (width * height > MAX_PIXELS) {
        return { ok: false, error: TOO_LARGE }
      }
      channels = colorType === COLOR_RGBA ? 4 : 3
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      sawEnd = true
      break
    } else if (type === 'IHDR') {
      return { ok: false, error: DAMAGED_PNG }
    } else if (type !== 'PLTE' && (file[at + 4] & 0x20) === 0) {
      // An unknown critical chunk (upper-case first letter) can't be skipped safely.
      // PLTE is fine: in an RGB or RGBA image it's only a suggested palette.
      return { ok: false, error: UNSUPPORTED_PNG }
    }
    at += 12 + length
  }
  if (!sawHeader || !sawEnd || idat.length === 0) {
    return { ok: false, error: DAMAGED_PNG }
  }

  const stride = width * channels
  const expected = height * (1 + stride)
  let raw: Uint8Array | null
  try {
    raw = await inflateLimited(concat(idat), expected)
  } catch {
    return { ok: false, error: DAMAGED_PNG }
  }
  if (raw === null || raw.length !== expected) {
    return { ok: false, error: DAMAGED_PNG }
  }

  // Undo the per-row filters in place, then copy out the RGB channels
  const rgb = new Uint8Array(width * height * 3)
  let previous: Uint8Array = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const start = y * (1 + stride)
    const filterType = raw[start]
    const row = raw.subarray(start + 1, start + 1 + stride)
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? row[x - channels] : 0
      const up = previous[x]
      const upLeft = x >= channels ? previous[x - channels] : 0
      let predictor: number
      switch (filterType) {
        case 0:
          predictor = 0
          break
        case 1:
          predictor = left
          break
        case 2:
          predictor = up
          break
        case 3:
          predictor = (left + up) >> 1
          break
        case 4:
          predictor = paeth(left, up, upLeft)
          break
        default:
          return { ok: false, error: DAMAGED_PNG }
      }
      row[x] = (row[x] + predictor) & 0xff
    }
    for (let x = 0; x < width; x++) {
      const from = x * channels
      const to = (y * width + x) * 3
      rgb[to] = row[from]
      rgb[to + 1] = row[from + 1]
      rgb[to + 2] = row[from + 2]
    }
    previous = row
  }
  return { ok: true, value: { width, height, rgb } }
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i)
  }
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

/**
 * Encode RGB pixels as an 8-bit RGB PNG. Rows use the Sub filter (each byte minus
 * the one to its left), which suits photos; pixels come back exactly as given.
 */
export async function encodePng(image: RgbImage): Promise<Uint8Array<ArrayBuffer>> {
  const { width, height, rgb } = image
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new RangeError('Width and height must be whole numbers above 0')
  }
  if (width * height > MAX_PIXELS || rgb.length !== width * height * 3) {
    throw new RangeError('Pixel data must be width x height x 3 bytes, up to MAX_PIXELS')
  }
  const stride = width * 3
  const raw = new Uint8Array(height * (1 + stride))
  for (let y = 0; y < height; y++) {
    const start = y * (1 + stride)
    raw[start] = 1 // Sub
    const row = rgb.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x++) {
      raw[start + 1 + x] = (row[x] - (x >= 3 ? row[x - 3] : 0)) & 0xff
    }
  }
  const compressed = await readAll(streamOf(raw).pipeThrough(new CompressionStream('deflate')), Number.MAX_SAFE_INTEGER)
  if (compressed === null) {
    throw new Error('Compression failed')
  }

  const header = new Uint8Array(13)
  const headerView = new DataView(header.buffer)
  headerView.setUint32(0, width)
  headerView.setUint32(4, height)
  header[8] = 8 // bit depth
  header[9] = COLOR_RGB
  return concat([new Uint8Array(SIGNATURE), chunk('IHDR', header), chunk('IDAT', compressed), chunk('IEND', new Uint8Array(0))])
}
