import rateLimit from '@fastify/rate-limit'
import type { FastifyInstance } from 'fastify'
import Fastify from 'fastify'
import { registerAuthRoutes } from './auth/routes.ts'
import { HTTP_NO_CONTENT } from './http.ts'
import { registerProfileRoutes } from './profiles/routes.ts'
import { registerUploadRoutes } from './uploads/routes.ts'

type TrustProxy = false | string[] | ((address: string, hop: number) => boolean)

/**
 * Parse the trusted reverse proxies from `TRUST_PROXY`; off by default.
 *
 * @param value Hop count or comma-separated proxy addresses/CIDRs.
 * @returns The proxy trust rule, or false when unset.
 */
export function parseTrustProxy(value: string | undefined): TrustProxy {
  if (value === undefined || value.trim() === '') return false
  const trimmed = value.trim()
  if (/^\d+$/u.test(trimmed)) {
    const hops = Number(trimmed)
    return hops === 0 ? false : (_address, hop) => hop < hops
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
  const app = Fastify({ logger: true, trustProxy: parseTrustProxy(process.env.TRUST_PROXY) })

  // Per-route limits need the plugin loaded before the routes register.
  app.register(async (scope) => {
    await scope.register(rateLimit, { global: false })
    registerAuthRoutes(scope)
    registerProfileRoutes(scope)
    registerUploadRoutes(scope)
  })

  // Cross-origin browser calls with Bearer auth (no cookies), so a wildcard origin is safe.
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('access-control-allow-origin', '*')
    reply.header('access-control-allow-methods', 'GET, POST, PUT, OPTIONS')
    reply.header('access-control-allow-headers', 'authorization, content-type')
    return payload
  })

  app.options('/*', (_request, reply) => {
    reply.code(HTTP_NO_CONTENT).send()
  })

  app.get('/health', () => {
    return { status: 'ok' }
  })

  return app
}
