import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { authenticate } from '../auth/token.ts'
import { authenticatedAddress, HTTP_BAD_GATEWAY, HTTP_BAD_REQUEST, HTTP_INTERNAL_SERVER_ERROR, HTTP_TOO_MANY_REQUESTS } from '../http.ts'
import { uploadRateLimit } from '../rate-limit.ts'
import { isRecord } from '../record.ts'
import { coverFilename, processCover } from './cover.ts'
import { pinImage, pinJson, PinningError, safeFilename } from './pinata.ts'
import { reserveUpload } from './quota.ts'

const MAX_UPLOAD_BYTES = 5_242_880

// Keep one wallet from pinning oversized blobs to the platform's Pinata account.
const MAX_METADATA_NAME = 123 // Matches the contract's title cap.
const MAX_METADATA_DESCRIPTION = 2_000
const MAX_METADATA_IMAGE = 512
const MAX_METADATA_CATEGORY = 64
const IPFS_PREFIX = 'ipfs://'

/**
 * True when an optional field is absent or a string within its cap.
 *
 * @param value Field value.
 * @param max Maximum length.
 * @returns True for undefined or in-range string values.
 */
function isOptionalStringWithin(value: unknown, max: number): value is string | undefined {
  if (value === undefined) return true
  return typeof value === 'string' && value.length <= max
}

/**
 * True for an `ipfs://` URI with a non-empty, traversal-free path; mirrors the frontend cover gate so both accept the same images.
 *
 * @param value Image field value.
 * @returns True for a safe IPFS image URI.
 */
function isSafeIpfsImage(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed.startsWith(IPFS_PREFIX)) return false
  const rest = trimmed.slice(IPFS_PREFIX.length)
  if (rest === '') return false
  let decoded: string
  try {
    decoded = decodeURIComponent(rest)
  } catch {
    return false
  }
  return !decoded.includes('..') && !decoded.includes('\\') && !decoded.includes('?') && !decoded.includes('#')
}

/**
 * True when the optional image is absent, blank, or a safe `ipfs://` URI within its cap.
 *
 * @param value Image field value.
 * @returns True for an allowed image value.
 */
function isOptionalIpfsImage(value: unknown): value is string | undefined {
  if (!isOptionalStringWithin(value, MAX_METADATA_IMAGE)) return false
  return value === undefined || value === '' || isSafeIpfsImage(value)
}

/**
 * Validate the metadata body and normalize it for pinning; blanks are omitted.
 *
 * @param body Decoded request body.
 * @returns The metadata to pin, or undefined when a field is invalid or nothing beyond the name remains.
 */
function parseMetadataBody(body: Record<string, unknown>): Record<string, string> | undefined {
  const { name, description, image, category } = body
  if (typeof name !== 'string' || name === '' || name.length > MAX_METADATA_NAME) return undefined
  if (!isOptionalStringWithin(description, MAX_METADATA_DESCRIPTION)) return undefined
  if (!isOptionalIpfsImage(image)) return undefined
  if (!isOptionalStringWithin(category, MAX_METADATA_CATEGORY)) return undefined
  const metadata: Record<string, string> = { name }
  if (description !== undefined && description !== '') metadata.description = description
  if (image !== undefined && image !== '') metadata.image = image.trim()
  if (category !== undefined && category !== '') metadata.category = category
  return Object.keys(metadata).length === 1 ? undefined : metadata
}

/**
 * Reserve the upload against the caller's daily budget, replying 429 when it does not fit.
 *
 * @param request Incoming request.
 * @param reply Outgoing reply.
 * @param bytes Upload size in bytes.
 * @returns True when the caller may proceed.
 */
async function reserveOrReject(request: FastifyRequest, reply: FastifyReply, bytes: number): Promise<boolean> {
  const address = authenticatedAddress(request)
  const reservation = await reserveUpload(address, bytes)
  if (!reservation.allowed) {
    await reply.code(HTTP_TOO_MANY_REQUESTS).send({ error: 'Daily upload limit reached. Try again tomorrow.' })
    return false
  }
  if (reservation.alert) {
    request.log.warn({ event: 'upload_quota_alert', address, bytes }, 'upload daily volume crossed the alert threshold')
  }
  return true
}

/**
 * Register the image and metadata pinning endpoints.
 *
 * @param app Fastify instance.
 */
function registerUploadRoutes(app: FastifyInstance): void {
  // Keyed by wallet, so one address cannot spend the shared Pinata quota for everyone.
  const limitUploads = app.rateLimit({
    ...uploadRateLimit(),
    keyGenerator: (request) => authenticatedAddress(request),
    errorResponseBuilder: (_request, context) => ({
      statusCode: context.statusCode,
      error: 'Too Many Requests',
      message: 'Too many uploads. Wait a minute and try again.',
    }),
  })
  // Raw image bytes (no multipart parser needed); anything else 400s below.
  app.addContentTypeParser(/^image\//u, { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body)
  })

  // Authenticated (Pinata quota); the image/* parser above only runs for that content type.
  app.post<{ Body: Uint8Array<ArrayBuffer>; Querystring: { filename?: unknown } }>(
    '/uploads',
    { preHandler: [authenticate, limitUploads], bodyLimit: MAX_UPLOAD_BYTES },
    async (request, reply) => {
      if (!(request.body instanceof Uint8Array)) {
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'an image body is required' })
        return
      }
      const cover = await processCover(request.body)
      if (!cover.ok) {
        await reply.code(HTTP_BAD_REQUEST).send({ error: cover.message })
        return
      }
      if (!(await reserveOrReject(request, reply, cover.image.bytes.length))) return
      try {
        await reply.send({
          cid: await pinImage(cover.image.bytes, cover.image.contentType, coverFilename(safeFilename(request.query.filename))),
        })
      } catch (error) {
        request.log.error({ err: error }, 'upload failed')
        if (error instanceof PinningError) {
          await reply.code(HTTP_BAD_GATEWAY).send({ error: 'pinning failed' })
        } else {
          await reply.code(HTTP_INTERNAL_SERVER_ERROR).send({ error: 'upload failed' })
        }
      }
    },
  )

  // Authenticated: pinning spends the platform's Pinata quota.
  app.post<{ Body: { name: unknown; description: unknown; image: unknown; category: unknown } }>(
    '/uploads/metadata',
    { preHandler: [authenticate, limitUploads] },
    async (request, reply) => {
      const body: Record<string, unknown> = isRecord(request.body) ? request.body : {}
      const metadata = parseMetadataBody(body)
      if (metadata === undefined) {
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'metadata fields are missing, invalid, or too long' })
        return
      }
      if (!(await reserveOrReject(request, reply, Buffer.byteLength(JSON.stringify(metadata))))) return
      try {
        await reply.send({ cid: await pinJson(metadata) })
      } catch (error) {
        request.log.error({ err: error }, 'metadata upload failed')
        if (error instanceof PinningError) {
          await reply.code(HTTP_BAD_GATEWAY).send({ error: 'pinning failed' })
        } else {
          await reply.code(HTTP_INTERNAL_SERVER_ERROR).send({ error: 'upload failed' })
        }
      }
    },
  )
}

export { registerUploadRoutes }
