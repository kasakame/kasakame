import type { FastifyReply, FastifyRequest } from 'fastify'
import { createIpRateLimitHook, createWalletRateLimitHook, ownerIpRateLimit, ROUTE_RATE_MESSAGE, routeRateLimit } from '../rate-limit.ts'
import { authenticate } from './session.ts'

type Guard = (request: FastifyRequest, reply: FastifyReply) => Promise<void>

/**
 * Build the per-request guards for authenticated owner routes: IP limit, session auth, wallet limit.
 *
 * @returns Fresh onRequest hooks with per-route limiter state.
 */
function ownerGuards(): Guard[] {
  return [
    createIpRateLimitHook(ownerIpRateLimit(), ROUTE_RATE_MESSAGE),
    authenticate,
    createWalletRateLimitHook(routeRateLimit(), ROUTE_RATE_MESSAGE),
  ]
}

export { ownerGuards }
