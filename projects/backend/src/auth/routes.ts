import type { FastifyRequest } from 'fastify'
import { ValidationError } from '../errors.ts'
import type { BackendApp } from '../http.ts'
import { authenticatedAddress } from '../http.ts'
import { routeRateLimit } from '../rate-limit.ts'
import {
  ChallengeBodySchema,
  ChallengeResponseSchema,
  MeResponseSchema,
  TokenResponseSchema,
  VerifyBodySchema,
  VerifyTxnBodySchema,
} from '../schemas.ts'
import { createChallenge } from './challenge.ts'
import { ownerGuards } from './guards.ts'
import { verifyChallenge, verifyTransactionChallenge } from './verify.ts'

const CHALLENGE_BODY_LIMIT = 1_024
const VERIFY_BODY_LIMIT = 8_192

async function verificationToken(request: FastifyRequest, verify: () => Promise<string>): Promise<{ token: string }> {
  try {
    return { token: await verify() }
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error
    request.log.info({ reason: error.message }, 'challenge verification failed')
    throw new ValidationError('challenge verification failed')
  }
}

/**
 * Register the wallet-signature auth endpoints and `/me`.
 *
 * @param app Fastify instance.
 */
function registerAuthRoutes(app: BackendApp): void {
  const runtime = { config: app.config, pool: app.pool }

  app.post(
    '/auth/challenge',
    {
      config: { rateLimit: routeRateLimit() },
      bodyLimit: CHALLENGE_BODY_LIMIT,
      schema: { body: ChallengeBodySchema, response: { 200: ChallengeResponseSchema } },
    },
    async (request) => createChallenge(request.body.address, runtime.pool),
  )

  app.post(
    '/auth/verify',
    {
      config: { rateLimit: routeRateLimit() },
      bodyLimit: VERIFY_BODY_LIMIT,
      schema: { body: VerifyBodySchema, response: { 200: TokenResponseSchema } },
    },
    async (request) => {
      const { address, data, authenticatorData, signature } = request.body
      return verificationToken(request, () => verifyChallenge(address, data, authenticatorData, signature, runtime))
    },
  )

  app.post(
    '/auth/verify-txn',
    {
      config: { rateLimit: routeRateLimit() },
      bodyLimit: VERIFY_BODY_LIMIT,
      schema: { body: VerifyTxnBodySchema, response: { 200: TokenResponseSchema } },
    },
    async (request) => {
      const { address, signedTxn } = request.body
      return verificationToken(request, () => verifyTransactionChallenge(address, signedTxn, runtime))
    },
  )

  app.get('/me', { onRequest: ownerGuards(), schema: { response: { 200: MeResponseSchema } } }, (request) => ({
    address: authenticatedAddress(request),
  }))
}

export { registerAuthRoutes }
