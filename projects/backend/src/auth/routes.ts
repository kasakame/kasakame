import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { ValidationError } from '../errors.ts'
import type { BackendApp } from '../http.ts'
import { authenticatedAddress } from '../http.ts'
import { routeRateLimit } from '../rate-limit.ts'
import {
  AddressResponseSchema,
  ChallengeBodySchema,
  ChallengeResponseSchema,
  LogoutResponseSchema,
  VerifyBodySchema,
  VerifyTxnBodySchema,
} from '../schemas.ts'
import { createChallenge } from './challenge.ts'
import { ownerGuards } from './guards.ts'
import { clearSessionCookie, createSession, readSessionToken, revokeAllSessions, revokeSession, setSessionCookie } from './session.ts'
import { verifyChallenge, verifyTransactionChallenge } from './verify.ts'

const CHALLENGE_BODY_LIMIT = 1_024
const VERIFY_BODY_LIMIT = 8_192

async function verifiedSession(
  request: FastifyRequest,
  reply: FastifyReply,
  verify: () => Promise<void>,
  address: string,
  pool: Pool,
): Promise<{ address: string }> {
  try {
    await verify()
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error
    request.log.info({ reason: error.message }, 'challenge verification failed')
    throw new ValidationError('challenge verification failed')
  }
  setSessionCookie(request, reply, await createSession(address, pool))
  return { address }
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
      schema: { body: VerifyBodySchema, response: { 200: AddressResponseSchema } },
    },
    async (request, reply) => {
      const { address, data, authenticatorData, signature } = request.body
      return verifiedSession(
        request,
        reply,
        () => verifyChallenge(address, data, authenticatorData, signature, runtime),
        address,
        runtime.pool,
      )
    },
  )

  app.post(
    '/auth/verify-txn',
    {
      config: { rateLimit: routeRateLimit() },
      bodyLimit: VERIFY_BODY_LIMIT,
      schema: { body: VerifyTxnBodySchema, response: { 200: AddressResponseSchema } },
    },
    async (request, reply) => {
      const { address, signedTxn } = request.body
      return verifiedSession(request, reply, () => verifyTransactionChallenge(address, signedTxn, runtime), address, runtime.pool)
    },
  )

  app.post(
    '/auth/logout',
    {
      config: { rateLimit: routeRateLimit() },
      schema: { response: { 200: LogoutResponseSchema } },
    },
    async (request, reply) => {
      const token = readSessionToken(request, runtime.config)
      // eslint-disable-next-line security/detect-possible-timing-attacks -- comparing a cookie to undefined leaks no secret.
      if (token !== undefined) await revokeSession(token, runtime.pool)
      clearSessionCookie(request, reply)
      return { ok: true } as const
    },
  )

  app.post(
    '/auth/logout-all',
    {
      onRequest: ownerGuards(),
      schema: { response: { 200: LogoutResponseSchema } },
    },
    async (request, reply) => {
      await revokeAllSessions(authenticatedAddress(request), runtime.pool)
      clearSessionCookie(request, reply)
      return { ok: true } as const
    },
  )

  app.get('/me', { onRequest: ownerGuards(), schema: { response: { 200: AddressResponseSchema } } }, (request) => ({
    address: authenticatedAddress(request),
  }))
}

export { registerAuthRoutes }
