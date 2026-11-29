import algosdk from 'algosdk'
import type { FastifyReply, FastifyRequest } from 'fastify'
import Fastify from 'fastify'
import { authenticate, createChallenge, verifyChallenge, verifyTransactionChallenge } from './auth.js'
import { getProfile, getPublicProfile, getSettings, upsertProfile, upsertSettings } from './profiles.js'
import { PinningError, pinImage, pinJson, safeFilename } from './uploads.js'

const MAX_UPLOAD_BYTES = 5_242_880
const CHALLENGE_WINDOW_MS = 60_000
const CHALLENGE_MAX = 30

const HTTP_NO_CONTENT = 204
const HTTP_BAD_REQUEST = 400
const HTTP_NOT_FOUND = 404
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_INTERNAL_SERVER_ERROR = 500
const HTTP_BAD_GATEWAY = 502

function authenticatedAddress(request: FastifyRequest): string {
  /* v8 ignore next - authenticate rejects the request before any protected handler runs. */
  if (request.address === undefined) throw new Error('request is not authenticated')
  return request.address
}

/**
 * Build the Fastify application with all routes. Exported for inject-based tests.
 *
 * @returns The configured Fastify instance (not yet listening).
 */
export function buildApp() {
  const app = Fastify({ logger: true })
  // shortcut: per-process fixed window, move to a shared store when the backend runs multiple instances
  const challengeHits = new Map<string, { count: number; resetAt: number }>()
  let lastSweep = 0
  const limitChallenge = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const now = Date.now()
    if (now - lastSweep >= CHALLENGE_WINDOW_MS) {
      for (const [key, hit] of challengeHits) {
        if (hit.resetAt <= now) challengeHits.delete(key)
      }
      lastSweep = now
    }
    const hit = challengeHits.get(request.ip)
    if (hit === undefined || hit.resetAt <= now) {
      challengeHits.set(request.ip, { count: 1, resetAt: now + CHALLENGE_WINDOW_MS })
      return
    }
    if (hit.count >= CHALLENGE_MAX) {
      await reply.code(HTTP_TOO_MANY_REQUESTS).send({ error: 'too many challenge requests' })
      return
    }
    hit.count += 1
  }

  // Cross-origin browser calls with Bearer auth (no cookies), so a wildcard origin is safe.
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('access-control-allow-origin', '*')
    reply.header('access-control-allow-methods', 'GET, POST, OPTIONS')
    reply.header('access-control-allow-headers', 'authorization, content-type')
    return payload
  })

  app.options('/*', (_request, reply) => {
    reply.code(HTTP_NO_CONTENT).send()
  })

  app.get('/health', () => {
    return { status: 'ok' }
  })

  app.post<{ Body: { address: unknown } }>('/auth/challenge', { preHandler: limitChallenge }, async (request, reply) => {
    if (typeof request.body.address !== 'string' || !algosdk.isValidAddress(request.body.address)) {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'a valid address is required' })
      return
    }
    await reply.send(await createChallenge(request.body.address))
  })

  app.post<{ Body: { address: unknown; data: unknown; authenticatorData: unknown; signature: unknown } }>(
    '/auth/verify',
    async (request, reply) => {
      const { address, data, authenticatorData, signature } = request.body
      if (
        typeof address !== 'string' ||
        typeof data !== 'string' ||
        typeof authenticatorData !== 'string' ||
        typeof signature !== 'string'
      ) {
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'address, data, authenticatorData, and signature are required' })
        return
      }
      try {
        await reply.send({ token: await verifyChallenge(address, data, authenticatorData, signature) })
      } catch {
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'challenge verification failed' })
      }
    },
  )

  app.post<{ Body: { address: unknown; signedTxn: unknown } }>('/auth/verify-txn', async (request, reply) => {
    const { address, signedTxn } = request.body
    if (typeof address !== 'string' || typeof signedTxn !== 'string') {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'address and signedTxn are required' })
      return
    }
    try {
      await reply.send({ token: await verifyTransactionChallenge(address, signedTxn) })
    } catch {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'challenge verification failed' })
    }
  })

  app.get('/me', { preHandler: authenticate }, (request) => {
    return { address: request.address }
  })

  app.get<{ Querystring: { address: unknown } }>('/profiles', async (request, reply) => {
    const { address } = request.query
    if (typeof address !== 'string' || address === '') {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'address is required' })
      return
    }
    const profile = await getPublicProfile(address)
    if (profile === null) {
      await reply.code(HTTP_NOT_FOUND).send({ error: 'profile not found' })
      return
    }
    await reply.send(profile)
  })

  // Owner-only: the email is never part of the public profile response.
  app.get('/profiles/me', { preHandler: authenticate }, async (request, reply) => {
    const profile = await getProfile(authenticatedAddress(request))
    if (profile === null) {
      await reply.code(HTTP_NOT_FOUND).send({ error: 'profile not found' })
      return
    }
    await reply.send(profile)
  })

  app.put('/profiles', { preHandler: authenticate }, async (request, reply) => {
    try {
      await reply.send(await upsertProfile(authenticatedAddress(request), request.body))
    } catch {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'invalid profile' })
    }
  })

  app.get('/settings', { preHandler: authenticate }, async (request) => {
    return getSettings(authenticatedAddress(request))
  })

  app.put('/settings', { preHandler: authenticate }, async (request, reply) => {
    try {
      await reply.send(await upsertSettings(authenticatedAddress(request), request.body))
    } catch {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'invalid settings' })
    }
  })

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
      const { name, description, image, category } = request.body
      if (
        typeof name !== 'string' ||
        name === '' ||
        typeof image !== 'string' ||
        image === '' ||
        (description !== undefined && typeof description !== 'string') ||
        (category !== undefined && typeof category !== 'string')
      ) {
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'a name and image are required' })
        return
      }
      const metadata: Record<string, string> = { name, image }
      if (description !== undefined && description !== '') metadata.description = description
      if (category !== undefined && category !== '') metadata.category = category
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

  return app
}
