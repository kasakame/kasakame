import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { CoverResult, ProcessedCover } from './cover.ts'
import { coverFilename, processCover, validateCoverMetadata } from './cover.ts'

async function png(width = 4, height = 2): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#f00' } })
    .png()
    .toBuffer()
}

async function encoded(format: 'jpeg' | 'webp' | 'gif'): Promise<Buffer> {
  const image = sharp(await png())
  if (format === 'jpeg') return image.jpeg().toBuffer()
  if (format === 'webp') return image.webp().toBuffer()
  return image.gif().toBuffer()
}

function cover(result: CoverResult): ProcessedCover {
  if (!result.ok) throw new Error(result.message)
  return result.image
}

describe('validateCoverMetadata', () => {
  it('accepts matching dimensions and format', () => {
    expect(validateCoverMetadata('png', { format: 'png', width: 4, height: 2 })).toBeNull()
  })

  it('rejects a format mismatch', () => {
    expect(validateCoverMetadata('png', { format: 'jpeg', width: 4, height: 2 })).toBe('The cover image could not be read.')
  })

  it('rejects missing or non-positive dimensions', () => {
    expect(validateCoverMetadata('png', { format: 'png', height: 2 })).toBe('The cover image could not be read.')
    expect(validateCoverMetadata('png', { format: 'png', width: 4 })).toBe('The cover image could not be read.')
    expect(validateCoverMetadata('png', { format: 'png', width: 0, height: 2 })).toBe('The cover image could not be read.')
    expect(validateCoverMetadata('png', { format: 'png', width: 4, height: -1 })).toBe('The cover image could not be read.')
  })

  it('rejects oversized dimensions', () => {
    expect(validateCoverMetadata('png', { format: 'png', width: 4097, height: 1 })).toBe('Covers must be at most 4096 pixels per side.')
    expect(validateCoverMetadata('png', { format: 'png', width: 1, height: 4097 })).toBe('Covers must be at most 4096 pixels per side.')
  })
})

describe('processCover', () => {
  it('re-encodes a PNG to WebP without metadata', async () => {
    const image = cover(await processCover(await png()))
    expect(image.contentType).toBe('image/webp')
    const metadata = await sharp(image.bytes).metadata()
    expect(metadata.format).toBe('webp')
    expect(metadata.width).toBe(4)
    expect(metadata.height).toBe(2)
    expect(metadata.exif).toBeUndefined()
  })

  it.each(['jpeg', 'webp', 'gif'] as const)('accepts %s', async (format) => {
    const image = cover(await processCover(await encoded(format)))
    expect(image.contentType).toBe('image/webp')
  })

  it('applies EXIF rotation', async () => {
    const oriented = await sharp(await png(4, 2))
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()
    const image = cover(await processCover(oriented))
    const metadata = await sharp(image.bytes).metadata()
    expect(metadata.width).toBe(2)
    expect(metadata.height).toBe(4)
    expect(metadata.exif).toBeUndefined()
  })

  it('resizes the long edge to 2048', async () => {
    const image = cover(await processCover(await png(3000, 1000)))
    const metadata = await sharp(image.bytes).metadata()
    expect(metadata.width).toBe(2048)
    expect(metadata.height).toBeLessThanOrEqual(2048)
  })

  it('rejects SVG', async () => {
    const result = await processCover(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="2"></svg>'))
    expect(result).toStrictEqual({ ok: false, message: 'Covers must be PNG, JPEG, WebP, or GIF. SVG is not supported.' })
  })

  it.each([
    ['photo.PNG', 'photo.webp'],
    ['upload', 'upload.webp'],
    ['.hidden', 'cover.webp'],
    ['archive.tar.gz', 'archive.tar.webp'],
  ])('renames %s to %s', (name, expected) => {
    expect(coverFilename(name)).toBe(expected)
  })

  it('rejects a RIFF file that is not WebP', async () => {
    const result = await processCover(Buffer.from('RIFF0000NOPE', 'ascii'))
    expect(result).toStrictEqual({ ok: false, message: 'Covers must be PNG, JPEG, WebP, or GIF. SVG is not supported.' })
  })

  it('rejects an empty upload', async () => {
    const result = await processCover(Buffer.alloc(0))
    expect(result).toStrictEqual({ ok: false, message: 'Covers must be PNG, JPEG, WebP, or GIF. SVG is not supported.' })
  })

  it('rejects a malformed allowlisted file', async () => {
    const bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('not a png')])
    const result = await processCover(bytes)
    expect(result).toStrictEqual({ ok: false, message: 'The cover image could not be read.' })
  })

  it('rejects a cover that fails to decode', async () => {
    const result = await processCover((await png()).subarray(0, 80))
    expect(result).toStrictEqual({ ok: false, message: 'The cover image could not be read.' })
  })

  it.each([
    [4097, 1],
    [1, 4097],
  ] as const)('rejects a %ix%i cover', async (width, height) => {
    const result = await processCover(await png(width, height))
    expect(result).toStrictEqual({ ok: false, message: 'Covers must be at most 4096 pixels per side.' })
  })
})
