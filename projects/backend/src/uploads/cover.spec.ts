import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { ImageResult, ProcessedImage } from './cover.ts'
import { imageFilename, processImage, validateImageMetadata } from './cover.ts'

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

function processed(result: ImageResult): ProcessedImage {
  if (!result.ok) throw new Error(result.message)
  return result.image
}

describe('validateImageMetadata', () => {
  it('accepts matching dimensions and format', () => {
    expect(validateImageMetadata('png', { format: 'png', width: 4, height: 2 })).toBeNull()
  })

  it('rejects a format mismatch', () => {
    expect(validateImageMetadata('png', { format: 'jpeg', width: 4, height: 2 })).toBe('The cover image could not be read.')
  })

  it('rejects missing or non-positive dimensions', () => {
    expect(validateImageMetadata('png', { format: 'png', height: 2 })).toBe('The cover image could not be read.')
    expect(validateImageMetadata('png', { format: 'png', width: 4 })).toBe('The cover image could not be read.')
    expect(validateImageMetadata('png', { format: 'png', width: 0, height: 2 })).toBe('The cover image could not be read.')
    expect(validateImageMetadata('png', { format: 'png', width: 4, height: -1 })).toBe('The cover image could not be read.')
  })

  it('rejects oversized dimensions', () => {
    expect(validateImageMetadata('png', { format: 'png', width: 4097, height: 1 })).toBe('Covers must be at most 4096 pixels per side.')
    expect(validateImageMetadata('png', { format: 'png', width: 1, height: 4097 })).toBe('Covers must be at most 4096 pixels per side.')
  })

  it('reports avatar-specific validation messages', () => {
    expect(validateImageMetadata('png', { format: 'png', width: 4097, height: 1 }, 'avatar')).toBe(
      'Avatars must be at most 4096 pixels per side.',
    )
  })
})

describe('processImage', () => {
  it('re-encodes a PNG to WebP without metadata', async () => {
    const image = processed(await processImage(await png()))
    expect(image.contentType).toBe('image/webp')
    const metadata = await sharp(image.bytes).metadata()
    expect(metadata.format).toBe('webp')
    expect(metadata.width).toBe(4)
    expect(metadata.height).toBe(2)
    expect(metadata.exif).toBeUndefined()
  })

  it.each(['jpeg', 'webp', 'gif'] as const)('accepts %s', async (format) => {
    const image = processed(await processImage(await encoded(format)))
    expect(image.contentType).toBe('image/webp')
  })

  it('applies EXIF rotation', async () => {
    const oriented = await sharp(await png(4, 2))
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()
    const image = processed(await processImage(oriented))
    const metadata = await sharp(image.bytes).metadata()
    expect(metadata.width).toBe(2)
    expect(metadata.height).toBe(4)
    expect(metadata.exif).toBeUndefined()
  })

  it('resizes the cover long edge to 2048', async () => {
    const image = processed(await processImage(await png(3000, 1000)))
    const metadata = await sharp(image.bytes).metadata()
    expect(metadata.width).toBe(2048)
    expect(metadata.height).toBeLessThanOrEqual(2048)
  })

  it('applies EXIF rotation before cropping avatars', async () => {
    const oriented = await sharp({ create: { width: 4, height: 2, channels: 3, background: '#f00' } })
      .composite([{ input: { create: { width: 2, height: 2, channels: 3, background: '#00f' } }, left: 2, top: 0 }])
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()
    const image = processed(await processImage(oriented, 'avatar'))
    const top = await sharp(image.bytes).extract({ left: 64, top: 64, width: 1, height: 1 }).raw().toBuffer()
    const bottom = await sharp(image.bytes).extract({ left: 64, top: 192, width: 1, height: 1 }).raw().toBuffer()
    expect(top[0]).toBeGreaterThan(200)
    expect(top[2]).toBeLessThan(50)
    expect(bottom[2]).toBeGreaterThan(200)
    expect(bottom[0]).toBeLessThan(50)
  })

  it('center-crops an avatar to a 256px square WebP without metadata', async () => {
    const image = processed(await processImage(await png(3000, 1000), 'avatar'))
    expect(image.contentType).toBe('image/webp')
    const metadata = await sharp(image.bytes).metadata()
    expect(metadata.format).toBe('webp')
    expect(metadata.width).toBe(256)
    expect(metadata.height).toBe(256)
    expect(metadata.exif).toBeUndefined()
  })

  it('resizes small avatars to the same square size', async () => {
    const image = processed(await processImage(await png(), 'avatar'))
    const metadata = await sharp(image.bytes).metadata()
    expect(metadata.width).toBe(256)
    expect(metadata.height).toBe(256)
  })

  it.each([
    ['cover', 'Covers must be PNG, JPEG, WebP, or GIF. SVG is not supported.'],
    ['avatar', 'Avatars must be PNG, JPEG, WebP, or GIF. SVG is not supported.'],
  ] as const)('rejects SVG for %s', async (preset, message) => {
    const result = await processImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="2"></svg>'), preset)
    expect(result).toStrictEqual({ ok: false, message })
  })

  it.each([
    ['photo.PNG', 'photo.webp'],
    ['upload', 'upload.webp'],
    ['.hidden', 'cover.webp'],
    ['archive.tar.gz', 'archive.tar.webp'],
  ])('renames %s to %s', (name, expected) => {
    expect(imageFilename(name)).toBe(expected)
  })

  it('uses the preset as the fallback avatar filename', () => {
    expect(imageFilename('.hidden', 'avatar')).toBe('avatar.webp')
  })

  it('rejects a RIFF file that is not WebP', async () => {
    const result = await processImage(Buffer.from('RIFF0000NOPE', 'ascii'))
    expect(result).toStrictEqual({ ok: false, message: 'Covers must be PNG, JPEG, WebP, or GIF. SVG is not supported.' })
  })

  it('rejects an empty upload', async () => {
    const result = await processImage(Buffer.alloc(0))
    expect(result).toStrictEqual({ ok: false, message: 'Covers must be PNG, JPEG, WebP, or GIF. SVG is not supported.' })
  })

  it('rejects a malformed allowlisted file', async () => {
    const bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('not a png')])
    const result = await processImage(bytes)
    expect(result).toStrictEqual({ ok: false, message: 'The cover image could not be read.' })
  })

  it('rejects an avatar that fails to decode', async () => {
    const result = await processImage((await png()).subarray(0, 80), 'avatar')
    expect(result).toStrictEqual({ ok: false, message: 'The avatar image could not be read.' })
  })

  it('rejects a cover that fails to decode', async () => {
    const result = await processImage((await png()).subarray(0, 80))
    expect(result).toStrictEqual({ ok: false, message: 'The cover image could not be read.' })
  })

  it.each([
    [4097, 1],
    [1, 4097],
  ] as const)('rejects a %ix%i cover', async (width, height) => {
    const result = await processImage(await png(width, height))
    expect(result).toStrictEqual({ ok: false, message: 'Covers must be at most 4096 pixels per side.' })
  })
})
