import algosdk from 'algosdk'
import type { FastifyInstance } from 'fastify'
import { HTTP_BAD_REQUEST, isRecord } from '../http.ts'
import { createRateLimiter } from '../rate-limit.ts'
import { createChallenge } from './challenge.ts'
import { authenticate } from './token.ts'
import { verifyChallenge, verifyTransactionChallenge } from './verify.ts'

/**
 * Register the wallet-signature auth endpoints and `/me`.
 *
 * @param app Fastify instance.
 */
function registerAuthRoutes(app: FastifyInstance): void {
  const limitChallenge = createRateLimiter({ message: 'too many challenge requests' })
  const limitVerify = createRateLimiter({ message: 'too many verification requests' })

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
    { preHandler: limitVerify },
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

  app.post<{ Body: { address: unknown; signedTxn: unknown } }>('/auth/verify-txn', { preHandler: limitVerify }, async (request, reply) => {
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
