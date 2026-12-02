import { describe, expect, it } from 'vitest'
import { MAX_PHOTO_SIDE, fileSize, fitWithin, rgbaToRgb } from './photo'

describe('fitWithin', () => {
  it('scales photos down to 2048 pixels on the long side', () => {
    expect(MAX_PHOTO_SIDE).toBe(2048)
    expect(fitWithin(4032, 3024)).toEqual({ width: 2048, height: 1536 })
    expect(fitWithin(3024, 4032)).toEqual({ width: 1536, height: 2048 })
  })

  it('leaves photos that already fit alone', () => {
    expect(fitWithin(2048, 2048)).toEqual({ width: 2048, height: 2048 })
    expect(fitWithin(640, 480)).toEqual({ width: 640, height: 480 })
  })

  it('never shrinks a side below 1 pixel', () => {
    expect(fitWithin(100_000, 10)).toEqual({ width: 2048, height: 1 })
  })

  it.each([
    [0, 10],
    [10, 0],
    [Number.NaN, 10],
  ])('refuses %s x %s', (width, height) => {
    expect(() => fitWithin(width, height)).toThrow('above 0')
  })
})

describe('rgbaToRgb', () => {
  it('drops the alpha byte of each pixel', () => {
    const image = rgbaToRgb(2, 1, new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 0]))
    expect(Array.from(image.rgb)).toEqual([1, 2, 3, 4, 5, 6])
    expect([image.width, image.height]).toEqual([2, 1])
  })

  it('refuses the wrong number of bytes', () => {
    expect(() => rgbaToRgb(2, 2, new Uint8Array(15))).toThrow('x 4 bytes')
  })
})

describe('fileSize', () => {
  it.each([
    [500, '1 KB'],
    [640_000, '640 KB'],
    [8_400_000, '8.4 MB'],
  ])('%i bytes is %s', (bytes, text) => {
    expect(fileSize(bytes)).toBe(text)
  })
})
