import sharp from 'sharp'

const MAX_INPUT_DIMENSION = 4096
const MAX_OUTPUT_DIMENSION = 2048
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

const UNREADABLE = 'The cover image could not be read.'
const UNSUPPORTED = 'Covers must be PNG, JPEG, WebP, or GIF. SVG is not supported.'
const TOO_LARGE = `Covers must be at most ${String(MAX_INPUT_DIMENSION)} pixels per side.`

/** A validated cover, re-encoded to WebP. */
export interface ProcessedCover {
  bytes: Uint8Array<ArrayBuffer>
  contentType: 'image/webp'
}

/** The result of validating and re-encoding an upload. */
export type CoverResult = { ok: true; image: ProcessedCover } | { ok: false; message: string }

type CoverFormat = 'png' | 'jpeg' | 'gif' | 'webp'

interface CoverMetadata {
  width?: number
  height?: number
  format?: string
}

/**
 * Replace the upload extension with `.webp`, keeping the sanitized base name.
 *
 * @param name Sanitized upload name.
 * @returns The WebP filename.
 */
export function coverFilename(name: string): string {
  const base = name.replace(/\.[^.]+$/u, '')
  return `${base === '' ? 'cover' : base}.webp`
}

function startsWith(bytes: Buffer, signature: Buffer): boolean {
  return bytes.length >= signature.length && bytes.subarray(0, signature.length).equals(signature)
}

/**
 * Detect the format from magic bytes; null when the format is not allowlisted.
 *
 * @param input Cover bytes.
 * @returns The allowlisted format, or null.
 */
function detectFormat(input: Uint8Array): CoverFormat | null {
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
 * @returns A client-safe message, or null when valid.
 */
export function validateCoverMetadata(detected: CoverFormat, metadata: CoverMetadata): string | null {
  if (metadata.format !== detected) return UNREADABLE
  const { width, height } = metadata
  if (width === undefined || height === undefined || width <= 0 || height <= 0) return UNREADABLE
  if (width > MAX_INPUT_DIMENSION || height > MAX_INPUT_DIMENSION) return TOO_LARGE
  return null
}

/**
 * Validate a cover and re-encode it to WebP; strips metadata, applies EXIF rotation, and caps the long edge.
 *
 * @param input Raw upload bytes.
 * @returns The WebP cover, or a message safe to return to the client.
 */
export async function processCover(input: Uint8Array): Promise<CoverResult> {
  const detected = detectFormat(input)
  if (detected === null) return { ok: false, message: UNSUPPORTED }
  let metadata
  try {
    metadata = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()
  } catch {
    return { ok: false, message: UNREADABLE }
  }
  const problem = validateCoverMetadata(detected, metadata)
  if (problem !== null) return { ok: false, message: problem }
  try {
    const bytes = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: MAX_OUTPUT_DIMENSION, height: MAX_OUTPUT_DIMENSION, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer()
    return { ok: true, image: { bytes: Uint8Array.from(bytes), contentType: 'image/webp' } }
  } catch {
    return { ok: false, message: UNREADABLE }
  }
}
