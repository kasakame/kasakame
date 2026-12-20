import sharp from 'sharp'

const MAX_INPUT_DIMENSION = 4096
const MAX_OUTPUT_DIMENSION = 2048
const AVATAR_OUTPUT_DIMENSION = 256
const MAX_INPUT_PIXELS = MAX_INPUT_DIMENSION * MAX_INPUT_DIMENSION
const WEBP_QUALITY = 82

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex')
const JPEG_SIGNATURE = Buffer.from('ffd8ff', 'hex')
const GIF_SIGNATURE = Buffer.from('GIF8', 'ascii')
const RIFF_SIGNATURE = Buffer.from('RIFF', 'ascii')
const WEBP_SIGNATURE = Buffer.from('WEBP', 'ascii')
const RIFF_CHUNK_SIZE_BYTES = 4
const WEBP_FORMAT_OFFSET = RIFF_SIGNATURE.length + RIFF_CHUNK_SIZE_BYTES
const WEBP_HEADER_LENGTH = WEBP_FORMAT_OFFSET + WEBP_SIGNATURE.length

/** Upload rendering presets: cover keeps the long edge, avatar center-crops a square. */
export type ImagePreset = 'cover' | 'avatar'

interface ImageErrors {
  unreadable: string
  unsupported: string
  tooLarge: string
}

const IMAGE_ERRORS: Record<ImagePreset, ImageErrors> = {
  cover: {
    unreadable: 'The cover image could not be read.',
    unsupported: 'Covers must be PNG, JPEG, WebP, or GIF. SVG is not supported.',
    tooLarge: `Covers must be at most ${String(MAX_INPUT_DIMENSION)} pixels per side.`,
  },
  avatar: {
    unreadable: 'The avatar image could not be read.',
    unsupported: 'Avatars must be PNG, JPEG, WebP, or GIF. SVG is not supported.',
    tooLarge: `Avatars must be at most ${String(MAX_INPUT_DIMENSION)} pixels per side.`,
  },
}

/** A validated upload image, re-encoded to WebP. */
export interface ProcessedImage {
  bytes: Uint8Array<ArrayBuffer>
  contentType: 'image/webp'
}

/** The result of validating and re-encoding an upload. */
export type ImageResult = { ok: true; image: ProcessedImage } | { ok: false; message: string }

type ImageFormat = 'png' | 'jpeg' | 'gif' | 'webp'

interface ImageMetadata {
  width?: number
  height?: number
  format?: string
}

/**
 * Replace the upload extension with `.webp`, keeping the sanitized base name.
 *
 * @param name Sanitized upload name.
 * @param preset Preset used as the fallback name when the base is empty.
 * @returns The WebP filename.
 */
export function imageFilename(name: string, preset: ImagePreset = 'cover'): string {
  const base = name.replace(/\.[^.]+$/u, '')
  return `${base === '' ? preset : base}.webp`
}

function startsWith(bytes: Buffer, signature: Buffer): boolean {
  return bytes.length >= signature.length && bytes.subarray(0, signature.length).equals(signature)
}

/**
 * Detect the format from magic bytes; null when the format is not allowlisted.
 *
 * @param input Upload bytes.
 * @returns The allowlisted format, or null.
 */
function detectFormat(input: Uint8Array): ImageFormat | null {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (startsWith(bytes, PNG_SIGNATURE)) return 'png'
  if (startsWith(bytes, JPEG_SIGNATURE)) return 'jpeg'
  if (startsWith(bytes, GIF_SIGNATURE)) return 'gif'
  if (startsWith(bytes, RIFF_SIGNATURE) && bytes.subarray(WEBP_FORMAT_OFFSET, WEBP_HEADER_LENGTH).equals(WEBP_SIGNATURE)) {
    return 'webp'
  }
  return null
}

/**
 * Check the decoded dimensions and format against the magic-byte detection.
 *
 * @param detected Format detected from the magic bytes.
 * @param metadata Decoded image metadata.
 * @param preset Preset whose client-facing messages are used.
 * @returns A client-safe message, or null when valid.
 */
export function validateImageMetadata(detected: ImageFormat, metadata: ImageMetadata, preset: ImagePreset = 'cover'): string | null {
  const errors = IMAGE_ERRORS[preset]
  if (metadata.format !== detected) return errors.unreadable
  const { width, height } = metadata
  if (width === undefined || height === undefined || width <= 0 || height <= 0) return errors.unreadable
  if (width > MAX_INPUT_DIMENSION || height > MAX_INPUT_DIMENSION) return errors.tooLarge
  return null
}

/**
 * Validate an upload image and re-encode it to WebP; strips metadata, applies EXIF rotation, and sizes for the preset.
 *
 * @param input Raw upload bytes.
 * @param preset Cover keeps the long edge up to 2048 px; avatar center-crops a 256 px square.
 * @returns The WebP image, or a message safe to return to the client.
 */
export async function processImage(input: Uint8Array, preset: ImagePreset = 'cover'): Promise<ImageResult> {
  const errors = IMAGE_ERRORS[preset]
  const detected = detectFormat(input)
  if (detected === null) return { ok: false, message: errors.unsupported }
  let metadata
  try {
    metadata = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()
  } catch {
    return { ok: false, message: errors.unreadable }
  }
  const problem = validateImageMetadata(detected, metadata, preset)
  if (problem !== null) return { ok: false, message: problem }
  try {
    const bytes = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize(
        preset === 'avatar'
          ? { width: AVATAR_OUTPUT_DIMENSION, height: AVATAR_OUTPUT_DIMENSION, fit: 'cover', position: 'centre' }
          : { width: MAX_OUTPUT_DIMENSION, height: MAX_OUTPUT_DIMENSION, fit: 'inside', withoutEnlargement: true },
      )
      .webp({ quality: WEBP_QUALITY })
      .toBuffer()
    return { ok: true, image: { bytes: Uint8Array.from(bytes), contentType: 'image/webp' } }
  } catch {
    return { ok: false, message: errors.unreadable }
  }
}
