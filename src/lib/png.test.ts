import { describe, expect, it } from 'vitest'
import {
  DAMAGED_PNG,
  INFLATE_SLICE,
  MAX_PIXELS,
  NOT_PNG,
  TOO_LARGE,
  UNSUPPORTED_PNG,
  decodePng,
  encodePng,
  inflateLimited,
} from './png'
import type { RgbImage } from './png'

// Made with Python's zlib and its own PNG filter code (not this module), and
// checked with PIL. Valid images are 5 x 5 with pixel colours from px() below.
const FIXTURES = {
  rgbAllFilters:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAATElEQVR4nGNgYGgw4m1OkeqZpj77hMkGRnbbbiNeZiNeTiNe' +
    'fiNeUSZ2W25kxMxXFSaryi6ryiWryiurKsACEuZlZuflZOflZuflBgBh9gu2oDDwRQAAAABJRU5ErkJggg==',
  rgbaAllFilters:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAVklEQVR4nGNhYGjgMuJl1jDi5dQw4uXXMOIV1WBmt/WOl1Vl' +
    'd5RV5XKUVeV1lFUVcGRit+WOQseMotsXSqBrZ5D5sqbIj3H9rAa+HYc2SR9/9UTjjhAATsUWbWoAQK8AAAAASUVORK5CYII=',
  splitWithExtras:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAAFnRFWHRDb21tZW50AG1hZGUgaW4gYSB0ZXN0g1x+vAAAAAxQ' +
    'TFRFAAECAwQFBgcICQoL3Ew4nAAAAAdJREFUeJxjYWBoMGJXFIgAAAANSURBVOJlNuLlNOLlN+IVZWE7PqVNAAAAFklEQVS3' +
    '5WbnZWbn5WTn5Wbn5SaVDwDh5ATFOtOn5QAAAABJRU5ErkJggg==',
  greyscale:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAAAAACoBHk5AAAAJ0lEQVR4nGNgMEqZdoKB3TJ77nkGPoeiJdcYRN0rV99lkPFr' +
    '2PQEAJUkCyPUQEK1AAAAAElFTkSuQmCC',
  palette:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAMAAAC6sdbXAAAAHlBMVEUAAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB1y' +
    'Sg6HAAAAC0lEQVR4nGNgwAcAAB4AAfb96ZYAAAAASUVORK5CYII=',
  sixteenBit:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFEAIAAABSnW3xAAAApklEQVR4nAGbAGT/AAAAAACAgDIyDQ2Dg2RkGhqMjJaWJyeb' +
    'm8jINDSwsAAHBz09i4s5OUpKjo5ra1dXl5ednWRkpqbPz3Fxu7sADg56epaWQECHh5mZcnKUlKKipKShobGx1taursbGABUV' +
    't7ehoUdHxMSkpHl50dGtraur3t68vN3d6+vR0QAcHPT0rKxOTgEBr6+AgA4OuLiyshsbx8fk5Cgo3NyJDUv96B4VEgAAAABJ' +
    'RU5ErkJggg==',
  interlaced: 'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAF1CoEkAAAADElEQVR4nGNgoD0AAABkAAGGZDw1AAAAAElFTkSuQmCC',
  badCrc:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAATElEQVR4nJxgYGgw4m1OkeqZpj77hMkGRnbbbiNeZiNeTiNe' +
    'fiNeUSZ2W25kxMxXFSaryi6ryiWryiurKsACEuZlZuflZOflZuflBgBh9gu2oDDwRQAAAABJRU5ErkJggg==',
  truncated:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAATElEQVR4nGNgYGgw4m1OkeqZpj77hMkGRnbbbiNeZiNeTiNe' +
    'fiNeUSZ2W25kxMxXFSaryi6ryiWryiurKsACEuZlZuflZOflZuflBgA=',
  badFilterByte:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAAW0lEQVR4nAFQAK//BwAAgDINg2QajJYnm8g0sAAHPYs5So5r' +
    'V5edZKbPcbsADnqWQIeZcpSipKGx1q7GABW3oUfEpHnRravevN3r0QAc9KxOAa+ADriyG8fkKNxQYyYGVPQluwAAAABJRU5E' +
    'rkJggg==',
  junkZlib:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAAHElEQVR0aGlzIGlzIG5vdCB6bGliIGRhdGEgYXQgYWxsavq4' +
    'AQAAAABJRU5ErkJggg==',
  shortData:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAAVklEQVR4nAFLALT/AAAAgDINg2QajJYnm8g0sAAHPYs5So5r' +
    'V5edZKbPcbsADnqWQIeZcpSipKGx1q7GABW3oUfEpHnRravevN3r0QAc9KxOAa+ADriylqAjNffTIUsAAAAASUVORK5CYII=',
  noEnd:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAAW0lEQVR4nAFQAK//AAAAgDINg2QajJYnm8g0sAAHPYs5So5r' +
    'V5edZKbPcbsADnqWQIeZcpSipKGx1q7GABW3oUfEpHnRravevN3r0QAc9KxOAa+ADriyG8fkKNxOMyX/OrlW8A==',
  tooLarge: 'iVBORw0KGgoAAAANSUhEUgAAJxAAACcQCAIAAAA1LPVwAAAAC0lEQVR4nGNggAEAAAoAAX+AdF4AAAAASUVORK5CYII=',
  bomb:
    'iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAIAAAD/gAIDAAAHqElEQVR42u3BAQEAAACCIP+vbkhAAQAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAbwaGQgABieVE7AAAAABJRU5ErkJg' +
    'gg==',
  unknownCritical:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAAAUFCQ0R4KrtWxAAAAFtJREFUeJwBUACv/wAAAIAyDYNkGoyW' +
    'J5vINLAABz2LOUqOa1eXnWSmz3G7AA56lkCHmXKUoqShsdauxgAVt6FHxKR50a2r3rzd69EAHPSsTgGvgA64shvH5CjcTjMl' +
    '/zq5VvAAAAAASUVORK5CYII=',
}

function bytes(name: keyof typeof FIXTURES): Uint8Array<ArrayBuffer> {
  const binary = atob(FIXTURES[name])
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
}

/** The colour the fixtures use at x, y. */
function px(x: number, y: number): [number, number, number] {
  return [(x * 50 + y * 7) % 256, (x * 13 + y * 61) % 256, (x * x * 3 + y * 11 + 128) % 256]
}

async function decoded(name: keyof typeof FIXTURES): Promise<RgbImage> {
  const result = await decodePng(bytes(name))
  if (!result.ok) {
    throw new Error(result.error)
  }
  return result.value
}

function matchesFormula(image: RgbImage): boolean {
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const at = (y * image.width + x) * 3
      const [r, g, b] = px(x, y)
      if (image.rgb[at] !== r || image.rgb[at + 1] !== g || image.rgb[at + 2] !== b) {
        return false
      }
    }
  }
  return true
}

describe('decodePng', () => {
  it('reads an RGB image that uses all five row filters', async () => {
    const image = await decoded('rgbAllFilters')
    expect([image.width, image.height]).toEqual([5, 5])
    expect(matchesFormula(image)).toBe(true)
  })

  it('reads an RGBA image (all five filters) and drops the alpha', async () => {
    const image = await decoded('rgbaAllFilters')
    expect(image.rgb.length).toBe(5 * 5 * 3)
    expect(matchesFormula(image)).toBe(true)
  })

  it('joins split image data and skips extra chunks (text, suggested palette)', async () => {
    expect(matchesFormula(await decoded('splitWithExtras'))).toBe(true)
  })

  it.each([
    ['plain text', new TextEncoder().encode('hello, not a png')],
    ['an empty file', new Uint8Array(0)],
  ])('says %s is not a PNG', async (_label, file) => {
    expect(await decodePng(file)).toEqual({ ok: false, error: NOT_PNG })
  })

  const unsupported: (keyof typeof FIXTURES)[] = ['greyscale', 'palette', 'sixteenBit', 'interlaced', 'unknownCritical']
  it.each(unsupported)('says it cannot read %s images', async (name) => {
    expect(await decodePng(bytes(name))).toEqual({ ok: false, error: UNSUPPORTED_PNG })
  })

  const damaged: (keyof typeof FIXTURES)[] = ['badCrc', 'truncated', 'badFilterByte', 'junkZlib', 'shortData', 'noEnd']
  it.each(damaged)('says a file with %s is damaged', async (name) => {
    expect(await decodePng(bytes(name))).toEqual({ ok: false, error: DAMAGED_PNG })
  })

  it('refuses images over the pixel limit before decompressing anything', async () => {
    expect(MAX_PIXELS).toBe(40_000_000)
    expect(await decodePng(bytes('tooLarge'))).toEqual({ ok: false, error: TOO_LARGE })
  })

  it('stops decompressing data that expands past the image size (a zip bomb)', async () => {
    // 2 KB of data that would expand to 2 MB, for a 100 x 100 image that needs 30 KB
    expect(await decodePng(bytes('bomb'))).toEqual({ ok: false, error: DAMAGED_PNG })
  })
})

describe('encodePng', () => {
  function testImage(width: number, height: number): RgbImage {
    const rgb = new Uint8Array(width * height * 3)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        rgb.set(px(x, y), (y * width + x) * 3)
      }
    }
    return { width, height, rgb }
  }

  it.each([
    [1, 1],
    [5, 5],
    [7, 3],
    [300, 200],
  ])('round-trips a %i x %i image exactly', async (width, height) => {
    const image = testImage(width, height)
    const result = await decodePng(await encodePng(image))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect([result.value.width, result.value.height]).toEqual([width, height])
      expect(result.value.rgb.every((value, i) => value === image.rgb[i])).toBe(true)
    }
  })

  it('keeps every low bit (what hiding depends on)', async () => {
    const image = testImage(64, 64)
    for (let i = 0; i < image.rgb.length; i++) {
      image.rgb[i] = (image.rgb[i] & 0xfe) | ((i * 7919) % 3 === 0 ? 1 : 0)
    }
    const result = await decodePng(await encodePng(image))
    expect(result.ok && result.value.rgb.every((value, i) => value === image.rgb[i])).toBe(true)
  })

  it.each([
    ['zero width', { width: 0, height: 1, rgb: new Uint8Array(0) }],
    ['a fractional height', { width: 1, height: 1.5, rgb: new Uint8Array(3) }],
    ['too few bytes', { width: 2, height: 2, rgb: new Uint8Array(11) }],
  ])('throws for %s', async (_label, image) => {
    await expect(encodePng(image)).rejects.toThrow('must be')
  })
})

describe('inflateLimited', () => {
  async function zlib(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
    const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  }

  const text = new TextEncoder().encode('ghostink '.repeat(500))

  it('feeds small slices (4 KB)', () => {
    expect(INFLATE_SLICE).toBe(4096)
  })

  it.each([1, 7, 4096, 1_000_000])('gives back the data exactly with %i-byte slices', async (slice) => {
    const out = await inflateLimited(await zlib(text), 10_000, slice)
    expect(out !== null && out.length === text.length && out.every((v, i) => v === text[i])).toBe(true)
  })

  it('allows output exactly at the limit', async () => {
    expect((await inflateLimited(await zlib(text), text.length))?.length).toBe(text.length)
  })

  it('stops with null one byte past the limit', async () => {
    expect(await inflateLimited(await zlib(text), text.length - 1)).toBe(null)
  })

  it('stops a bomb: 64 MB of zeros, limit 30 KB', async () => {
    const bomb = await zlib(new Uint8Array(64 * 1024 * 1024))
    expect(bomb.length < 100_000).toBe(true) // about 64 KB of input
    expect(await inflateLimited(bomb, 30_100)).toBe(null)
  })

  it('gives back empty output for an empty payload, even with a limit of 0', async () => {
    const out = await inflateLimited(await zlib(new Uint8Array(0)), 0)
    expect(out?.length).toBe(0)
  })

  // A real zlib stream with its 4-byte checksum cut off: the header and data are fine,
  // so this only fails when the decompressor finds the stream ended too early
  it('throws for a zlib stream that is cut short', async () => {
    const full = await zlib(text)
    await expect(inflateLimited(full.subarray(0, full.length - 4), 10_000)).rejects.toThrow()
  })

  it('throws for data that is not zlib', async () => {
    await expect(inflateLimited(new TextEncoder().encode('not zlib data'), 1000)).rejects.toThrow()
  })
})
