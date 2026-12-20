import type { FastifyReply, FastifyRequest } from 'fastify'
import { authenticate } from '../auth/session.ts'
import { RateLimitError, ValidationError } from '../errors.ts'
import type { BackendApp } from '../http.ts'
import { authenticatedAddress, HTTP_FORBIDDEN } from '../http.ts'
import { createIpRateLimitHook, createWalletRateLimitHook, UPLOAD_RATE_MESSAGE, uploadIpRateLimit, uploadRateLimit } from '../rate-limit.ts'
import type { MetadataInput } from '../schemas.ts'
import { CidResponseSchema, MetadataBodySchema, UploadImageQuerySchema } from '../schemas.ts'
import { isAddressBlocked } from './abuse.ts'
import { coverFilename, processCover } from './cover.ts'
import { pinImage, pinJson, safeFilename } from './pinata.ts'
import { remainingUploadBytes, reserveUpload } from './quota.ts'

const MAX_UPLOAD_BYTES = 5_242_880
const MAX_METADATA_BODY_BYTES = 16_384
const DAILY_LIMIT_MESSAGE = 'Daily upload limit reached. Try again tomorrow.'

/**
 * Normalize the metadata body for pinning; blanks are omitted.
 *
 * @param body Validated metadata request body.
 * @returns The metadata to pin, or undefined when nothing beyond the name remains.
 */
function normalizeMetadata(body: MetadataInput): Record<string, string> | undefined {
  const { name, description, image, category } = body
  const metadata: Record<string, string> = { name }
  if (description !== undefined && description !== '') metadata.description = description
  if (image !== undefined && image !== '') metadata.image = image.trim()
  if (category !== undefined && category !== '') metadata.category = category
  return Object.keys(metadata).length === 1 ? undefined : metadata
}

/**
 * Reject uploads from blocked addresses after authentication.
 *
 * @param request Incoming request.
 * @param reply Outgoing reply.
 */
async function rejectBlockedAddress(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (await isAddressBlocked(authenticatedAddress(request), request.server.pool)) {
    await reply.code(HTTP_FORBIDDEN).send({ error: 'uploads are disabled for this address' })
  }
}

/**
 * Reserve the upload against the caller's daily budget, throwing 429 when it does not fit.
 *
 * @param request Incoming request.
 * @param bytes Upload size in bytes.
 */
async function reserveOrReject(request: FastifyRequest, bytes: number): Promise<void> {
  const address = authenticatedAddress(request)
  const reservation = await reserveUpload(address, bytes, request.server.pool)
  if (!reservation.allowed) throw new RateLimitError(DAILY_LIMIT_MESSAGE)
  if (reservation.alert) {
    request.log.warn({ event: 'upload_quota_alert', address, bytes }, 'upload daily volume crossed the alert threshold')
  }
}

/**
 * Register the image and metadata pinning endpoints.
 *
 * @param app Fastify instance.
 */
function registerUploadRoutes(app: BackendApp): void {
  const { config, pool } = app
  // Keyed by wallet, so one address cannot spend the shared Pinata quota for everyone.
  const limitUploads = createWalletRateLimitHook(uploadRateLimit(), UPLOAD_RATE_MESSAGE)
  const limitUploadsByIp = createIpRateLimitHook(uploadIpRateLimit(), UPLOAD_RATE_MESSAGE)
  // Raw image bytes (no multipart parser needed); anything else 400s below.
  app.addContentTypeParser(/^image\//u, { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body)
  })

  // Authenticated (Pinata quota); the image/* parser above only runs for that content type.
  app.post(
    '/uploads',
    {
      onRequest: [limitUploadsByIp, authenticate, rejectBlockedAddress, limitUploads],
      bodyLimit: MAX_UPLOAD_BYTES,
      schema: { querystring: UploadImageQuerySchema, response: { 200: CidResponseSchema } },
    },
    async (request) => {
      if (!(request.body instanceof Uint8Array)) throw new ValidationError('an image body is required')
      // Skip the Sharp decode when the wallet cannot cover the incoming body; the final reservation uses the encoded size.
      if ((await remainingUploadBytes(authenticatedAddress(request), pool)) < request.body.byteLength) {
        throw new RateLimitError(DAILY_LIMIT_MESSAGE)
      }
      const cover = await processCover(request.body)
      if (!cover.ok) throw new ValidationError(cover.message)
      await reserveOrReject(request, cover.image.bytes.length)
      return {
        cid: await pinImage(
          cover.image.bytes,
          cover.image.contentType,
          coverFilename(safeFilename(request.query.filename)),
          config.pinataJwt,
        ),
      }
    },
  )

  // Authenticated: pinning spends the platform's Pinata quota.
  app.post(
    '/uploads/metadata',
    {
      onRequest: [limitUploadsByIp, authenticate, rejectBlockedAddress, limitUploads],
      bodyLimit: MAX_METADATA_BODY_BYTES,
      schema: { body: MetadataBodySchema, response: { 200: CidResponseSchema } },
    },
    async (request) => {
      const metadata = normalizeMetadata(request.body)
      if (metadata === undefined) throw new ValidationError('metadata needs at least one field beyond name')
      await reserveOrReject(request, Buffer.byteLength(JSON.stringify(metadata)))
      return { cid: await pinJson(metadata, config.pinataJwt) }
    },
  )
}

export { registerUploadRoutes }
