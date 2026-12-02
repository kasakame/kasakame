import type { FastifyInstance } from 'fastify'
import { authenticate } from '../auth/token.ts'
import { HTTP_BAD_GATEWAY, HTTP_BAD_REQUEST, HTTP_INTERNAL_SERVER_ERROR, isRecord } from '../http.ts'
import { PinningError, pinImage, pinJson, safeFilename } from './pinata.ts'

const MAX_UPLOAD_BYTES = 5_242_880

// Keep one wallet from pinning oversized blobs to the platform's Pinata account.
const MAX_METADATA_NAME = 123 // Matches the contract's title cap.
const MAX_METADATA_DESCRIPTION = 2_000
const MAX_METADATA_IMAGE = 512
const MAX_METADATA_CATEGORY = 64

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
 * Validate the metadata body and normalize it for pinning; blanks are omitted.
 *
 * @param body Decoded request body.
 * @returns The metadata to pin, or undefined when a field is invalid or nothing beyond the name remains.
 */
function parseMetadataBody(body: Record<string, unknown>): Record<string, string> | undefined {
  const { name, description, image, category } = body
  if (typeof name !== 'string' || name === '' || name.length > MAX_METADATA_NAME) return undefined
  if (!isOptionalStringWithin(description, MAX_METADATA_DESCRIPTION)) return undefined
  if (!isOptionalStringWithin(image, MAX_METADATA_IMAGE)) return undefined
  if (!isOptionalStringWithin(category, MAX_METADATA_CATEGORY)) return undefined
  const metadata: Record<string, string> = { name }
  if (description !== undefined && description !== '') metadata.description = description
  if (image !== undefined && image !== '') metadata.image = image
  if (category !== undefined && category !== '') metadata.category = category
  return Object.keys(metadata).length === 1 ? undefined : metadata
}

/**
 * Register the image and metadata pinning endpoints.
 *
 * @param app Fastify instance.
 */
function registerUploadRoutes(app: FastifyInstance): void {
  // Raw image bytes (no multipart parser needed); anything else 400s below.
  app.addContentTypeParser(/^image\//u, { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body)
  })

  // Authenticated (Pinata quota); the image/* parser above only runs for that content type, so the Headers generic holds.
  app.post<{ Body: Uint8Array<ArrayBuffer>; Headers: { 'content-type': string }; Querystring: { filename?: unknown } }>(
    '/uploads',
    { preHandler: authenticate, bodyLimit: MAX_UPLOAD_BYTES },
    async (request, reply) => {
      if (!(request.body instanceof Uint8Array)) {
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'an image body is required' })
        return
      }
      try {
        await reply.send({ cid: await pinImage(request.body, request.headers['content-type'], safeFilename(request.query.filename)) })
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
    { preHandler: authenticate },
    async (request, reply) => {
      const body: Record<string, unknown> = isRecord(request.body) ? request.body : {}
      const metadata = parseMetadataBody(body)
      if (metadata === undefined) {
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'metadata fields are missing, invalid, or too long' })
        return
      }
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
