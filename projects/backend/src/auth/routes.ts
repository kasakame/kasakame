import algosdk from 'algosdk'
import type { FastifyInstance } from 'fastify'
import { rethrowUnlessValidation } from '../errors.ts'
import { HTTP_BAD_REQUEST } from '../http.ts'
import { routeRateLimit } from '../rate-limit.ts'
import { isRecord } from '../record.ts'
import { createChallenge } from './challenge.ts'
import { ownerGuards } from './guards.ts'
import { verifyChallenge, verifyTransactionChallenge } from './verify.ts'

/**
 * Register the wallet-signature auth endpoints and `/me`.
 *
 * @param app Fastify instance.
 */
function registerAuthRoutes(app: FastifyInstance): void {
  const runtime = { config: app.config, pool: app.pool }

  app.post<{ Body: { address: unknown } }>('/auth/challenge', { config: { rateLimit: routeRateLimit() } }, async (request, reply) => {
    const body: Record<string, unknown> = isRecord(request.body) ? request.body : {}
    if (typeof body.address !== 'string' || !algosdk.isValidAddress(body.address)) {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'a valid address is required' })
      return
    }
    await reply.send(await createChallenge(body.address, runtime.pool))
  })

  app.post<{ Body: { address: unknown; data: unknown; authenticatorData: unknown; signature: unknown } }>(
    '/auth/verify',
    { config: { rateLimit: routeRateLimit() } },
    async (request, reply) => {
      const body: Record<string, unknown> = isRecord(request.body) ? request.body : {}
      const { address, data, authenticatorData, signature } = body
      if (
        typeof address !== 'string' ||
        !algosdk.isValidAddress(address) ||
        typeof data !== 'string' ||
        typeof authenticatorData !== 'string' ||
        typeof signature !== 'string'
      ) {
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'address, data, authenticatorData, and signature are required' })
        return
      }
      try {
        await reply.send({ token: await verifyChallenge(address, data, authenticatorData, signature, runtime) })
      } catch (error) {
        rethrowUnlessValidation(error)
        request.log.info({ reason: error.message }, 'challenge verification failed')
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'challenge verification failed' })
      }
    },
  )

  app.post<{ Body: { address: unknown; signedTxn: unknown } }>(
    '/auth/verify-txn',
    { config: { rateLimit: routeRateLimit() } },
    async (request, reply) => {
      const body: Record<string, unknown> = isRecord(request.body) ? request.body : {}
      const { address, signedTxn } = body
      if (typeof address !== 'string' || !algosdk.isValidAddress(address) || typeof signedTxn !== 'string') {
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'address and signedTxn are required' })
        return
      }
      try {
        await reply.send({ token: await verifyTransactionChallenge(address, signedTxn, runtime) })
      } catch (error) {
        rethrowUnlessValidation(error)
        request.log.info({ reason: error.message }, 'challenge verification failed')
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'challenge verification failed' })
      }
    },
  )

  app.get('/me', { onRequest: ownerGuards() }, (request) => {
    return { address: request.address }
  })
}

export { registerAuthRoutes }
