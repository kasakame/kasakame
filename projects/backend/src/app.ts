import rateLimit from '@fastify/rate-limit'
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import Fastify from 'fastify'
import { registerAuthRoutes } from './auth/routes.ts'
import { pool } from './db.ts'
import { HTTP_INTERNAL_SERVER_ERROR, HTTP_NO_CONTENT, HTTP_SERVICE_UNAVAILABLE } from './http.ts'
import { registerModerationRoutes } from './moderation/routes.ts'
import { registerProfileRoutes } from './profiles/routes.ts'
import { createIpRateLimitHook, ipKey, ROUTE_RATE_MESSAGE, routeRateLimit } from './rate-limit.ts'
import { registerUploadRoutes } from './uploads/routes.ts'

type TrustProxy = false | string[]

/**
 * Parse the trusted reverse proxies from `TRUST_PROXY`; off by default.
 *
 * @param value Comma-separated proxy addresses or CIDRs.
 * @returns The proxy list, or false when unset.
 */
export function parseTrustProxy(value: string | undefined): TrustProxy {
  if (value === undefined || value.trim() === '') return false
  const trimmed = value.trim()
  if (/^\d+$/u.test(trimmed)) {
    throw new Error('TRUST_PROXY must list proxy addresses/CIDRs; a hop count cannot validate the proxy')
  }
  const entries = trimmed
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  return entries.length === 0 ? false : entries
}

/**
 * Build the Fastify application with all routes. Exported for inject-based tests.
 *
 * @returns The configured Fastify instance (not yet listening).
 */
export function buildApp(): FastifyInstance {
  const app = Fastify({
    logger: { redact: ['req.headers.authorization'] },
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  })

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error.statusCode !== undefined && error.statusCode < HTTP_INTERNAL_SERVER_ERROR) {
      reply.code(error.statusCode).send({ error: error.message })
      return
    }
    request.log.error({ err: error }, 'request failed')
    reply.code(HTTP_INTERNAL_SERVER_ERROR).send({ error: 'internal server error' })
  })

  const readiness = async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await pool().query('SELECT 1')
      return { status: 'ok' }
    } catch (error) {
      request.log.error({ err: error }, 'health check failed')
      return reply.code(HTTP_SERVICE_UNAVAILABLE).send({ status: 'unavailable' })
    }
  }
  const healthLimit = createIpRateLimitHook(routeRateLimit(), ROUTE_RATE_MESSAGE)

  // Per-route limits need the plugin loaded before the routes register.
  app.register(async (scope) => {
    await scope.register(rateLimit, { global: false, keyGenerator: (request) => ipKey(request.ip) })
    registerAuthRoutes(scope)
    registerModerationRoutes(scope)
    registerProfileRoutes(scope)
    registerUploadRoutes(scope)
    scope.get('/health/live', () => {
      return { status: 'ok' }
    })
    scope.get('/health/ready', { onRequest: healthLimit }, readiness)
    scope.get('/health', { onRequest: healthLimit }, readiness)
  })

  // Cross-origin browser calls with Bearer auth (no cookies), so a wildcard origin is safe.
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('access-control-allow-origin', '*')
    reply.header('access-control-allow-methods', 'GET, POST, PUT, OPTIONS')
    reply.header('access-control-allow-headers', 'authorization, content-type')
    reply.header('access-control-expose-headers', 'retry-after, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset')
    reply.header('cache-control', 'no-store')
    reply.header('x-content-type-options', 'nosniff')
    return payload
  })

  app.options('/*', (_request, reply) => {
    reply.code(HTTP_NO_CONTENT).send()
  })

  return app
}
