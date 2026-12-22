import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { authenticate } from '../auth/session.ts'
import { RateLimitError, ValidationError } from '../errors.ts'
import type { BackendApp } from '../http.ts'
import { authenticatedAddress, HTTP_FORBIDDEN } from '../http.ts'
import {
  createIpRateLimitHook,
  createWalletRateLimitHook,
  secondsUntilUtcMidnight,
  UPLOAD_RATE_MESSAGE,
  uploadIpRateLimit,
  uploadRateLimit,
} from '../rate-limit.ts'
import type { MetadataInput } from '../schemas.ts'
import { CidResponseSchema, MetadataBodySchema, UploadImageQuerySchema } from '../schemas.ts'
import type { UploadKind } from './abuse.ts'
import { isAddressBlocked, recordUpload } from './abuse.ts'
import { imageFilename, processImage } from './cover.ts'
import { pinImage, pinJson, safeFilename, unpinCid } from './pinata.ts'
import { remainingUploadBytes, reserveUpload } from './quota.ts'

const MAX_UPLOAD_BYTES = 5_242_880
const MAX_METADATA_BODY_BYTES = 16_384
const DAILY_LIMIT_MESSAGE = 'Daily upload limit reached. Try again tomorrow.'

type MetadataTierInput = NonNullable<MetadataInput['tiers']>[number]

interface UploadOutcome {
  address: string
  cid: string
  kind: UploadKind
  bytes: number
  startedAt: number
}

/**
 * Normalize the metadata body for pinning; blanks and empty arrays are omitted.
 *
 * @param body Validated metadata request body.
 * @returns The metadata to pin, or undefined when nothing beyond the name remains.
 */
function normalizeMetadata(body: MetadataInput): MetadataInput | undefined {
  const { name, description, image, category, tiers, faq, links } = body
  const metadata: MetadataInput = { name }
  if (description !== undefined && description !== '') metadata.description = description
  if (image !== undefined && image !== '') metadata.image = image.trim()
  if (category !== undefined && category !== '') metadata.category = category
  const normalizedTiers = tiers?.map((tier) => {
    const normalized: MetadataTierInput = { amount: tier.amount, label: tier.label }
    if (tier.description !== undefined && tier.description !== '') normalized.description = tier.description
    return normalized
  })
  if (normalizedTiers !== undefined && normalizedTiers.length > 0) metadata.tiers = normalizedTiers
  if (faq !== undefined && faq.length > 0) metadata.faq = faq
  if (links !== undefined && links.length > 0) metadata.links = links.map((link) => ({ label: link.label, url: link.url.trim() }))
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
 * Set the UTC midnight `Retry-After` header and throw the daily quota `429`.
 *
 * @param reply Outgoing reply.
 */
function throwDailyLimit(reply: FastifyReply): never {
  reply.header('retry-after', String(secondsUntilUtcMidnight()))
  throw new RateLimitError(DAILY_LIMIT_MESSAGE)
}

/**
 * Reserve the upload against the caller's daily budget, throwing 429 with `Retry-After` when it does not fit.
 *
 * @param request Incoming request.
 * @param reply Outgoing reply.
 * @param bytes Upload size in bytes.
 */
async function reserveOrReject(request: FastifyRequest, reply: FastifyReply, bytes: number): Promise<void> {
  const address = authenticatedAddress(request)
  const reservation = await reserveUpload(address, bytes, request.server.pool)
  if (!reservation.allowed) throwDailyLimit(reply)
  if (reservation.alert) {
    request.log.warn({ event: 'upload_quota_alert', address, bytes }, 'upload daily volume crossed the alert threshold')
  }
}

/**
 * Register the image and metadata pinning endpoints.
 *
 * @param app Fastify instance.
 */
async function registerUploadRoutes(app: BackendApp): Promise<void> {
  const { config, pool } = app
  const pinataTarget = { jwt: config.pinataJwt, apiUrl: config.pinataApiUrl }
  // Remove the Pinata pin when attribution cannot be stored so --all never misses a charged upload.
  const recordPinned = async (request: FastifyRequest, outcome: UploadOutcome): Promise<void> => {
    const { address, cid, kind, bytes, startedAt } = outcome
    try {
      await recordUpload(address, cid, kind, bytes, pool)
    } catch (error) {
      try {
        await unpinCid(cid, pinataTarget)
      } catch (unpinError) {
        request.log.error({ err: unpinError, cid, address }, 'failed to unpin upload after record failure')
      }
      throw error
    }
    request.log.info({ kind, bytes, cid, address, durationMs: Date.now() - startedAt }, 'upload completed')
  }
  // Keyed by wallet, so one address cannot spend the shared Pinata quota for everyone.
  const limitUploads = createWalletRateLimitHook(uploadRateLimit(), UPLOAD_RATE_MESSAGE)
  const limitUploadsByIp = createIpRateLimitHook(uploadIpRateLimit(), UPLOAD_RATE_MESSAGE)
  // Encapsulate the raw image/* parser so non-image routes still reject image/* bodies with 415.
  await app.register((rawScope, _options, done) => {
    const imageScope = rawScope.withTypeProvider<TypeBoxTypeProvider>()
    imageScope.addContentTypeParser(/^image\//u, { parseAs: 'buffer' }, (_request, body, parseDone) => {
      parseDone(null, body)
    })

    // Authenticated (Pinata quota); the image/* parser above only runs for that content type.
    imageScope.post(
      '/uploads',
      {
        onRequest: [limitUploadsByIp, authenticate, rejectBlockedAddress, limitUploads],
        bodyLimit: MAX_UPLOAD_BYTES,
        schema: { querystring: UploadImageQuerySchema, response: { 200: CidResponseSchema } },
      },
      async (request, reply) => {
        const startedAt = Date.now()
        if (!(request.body instanceof Uint8Array)) throw new ValidationError('an image body is required')
        const address = authenticatedAddress(request)
        // Skip the Sharp decode when the wallet cannot cover the incoming body; the final reservation uses the encoded size.
        if ((await remainingUploadBytes(address, pool)) < request.body.byteLength) {
          throwDailyLimit(reply)
        }
        const preset = request.query.kind ?? 'cover'
        const processed = await processImage(request.body, preset)
        if (!processed.ok) throw new ValidationError(processed.message)
        await reserveOrReject(request, reply, processed.image.bytes.length)
        const cid = await pinImage(
          processed.image.bytes,
          processed.image.contentType,
          imageFilename(safeFilename(request.query.filename), preset),
          { ...pinataTarget, address },
        )
        await recordPinned(request, {
          address,
          cid,
          kind: 'image',
          bytes: processed.image.bytes.length,
          startedAt,
        })
        return { cid }
      },
    )
    done()
  })

  // Authenticated: pinning spends the platform's Pinata quota.
  app.post(
    '/uploads/metadata',
    {
      onRequest: [limitUploadsByIp, authenticate, rejectBlockedAddress, limitUploads],
      bodyLimit: MAX_METADATA_BODY_BYTES,
      schema: { body: MetadataBodySchema, response: { 200: CidResponseSchema } },
    },
    async (request, reply) => {
      const startedAt = Date.now()
      const metadata = normalizeMetadata(request.body)
      if (metadata === undefined) throw new ValidationError('metadata needs at least one field beyond name')
      const bytes = Buffer.byteLength(JSON.stringify(metadata))
      await reserveOrReject(request, reply, bytes)
      const address = authenticatedAddress(request)
      const cid = await pinJson(metadata, { ...pinataTarget, address })
      await recordPinned(request, { address, cid, kind: 'metadata', bytes, startedAt })
      return { cid }
    },
  )
}

export { registerUploadRoutes }
