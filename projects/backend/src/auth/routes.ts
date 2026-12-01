import algosdk from 'algosdk'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { HTTP_BAD_REQUEST, HTTP_TOO_MANY_REQUESTS, isRecord } from '../http.js'
import { createChallenge } from './challenge.js'
import { authenticate } from './token.js'
import { verifyChallenge, verifyTransactionChallenge } from './verify.js'

const CHALLENGE_WINDOW_MS = 60_000
const CHALLENGE_MAX = 30

/**
 * Register the wallet-signature auth endpoints and `/me`.
 *
 * @param app Fastify instance.
 */
function registerAuthRoutes(app: FastifyInstance): void {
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

  app.post<{ Body: { address: unknown } }>('/auth/challenge', { preHandler: limitChallenge }, async (request, reply) => {
    const body: Record<string, unknown> = isRecord(request.body) ? request.body : {}
    if (typeof body.address !== 'string' || !algosdk.isValidAddress(body.address)) {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'a valid address is required' })
      return
    }
    await reply.send(await createChallenge(body.address))
  })

  app.post<{ Body: { address: unknown; data: unknown; authenticatorData: unknown; signature: unknown } }>(
    '/auth/verify',
    async (request, reply) => {
      const body: Record<string, unknown> = isRecord(request.body) ? request.body : {}
      const { address, data, authenticatorData, signature } = body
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
    const body: Record<string, unknown> = isRecord(request.body) ? request.body : {}
    const { address, signedTxn } = body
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
}

export { registerAuthRoutes }
