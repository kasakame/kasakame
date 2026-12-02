import rateLimit from '@fastify/rate-limit'
import type { FastifyInstance } from 'fastify'
import Fastify from 'fastify'
import { registerAuthRoutes } from './auth/routes.ts'
import { HTTP_NO_CONTENT } from './http.ts'
import { registerProfileRoutes } from './profiles/routes.ts'
import { registerUploadRoutes } from './uploads/routes.ts'

/**
 * Build the Fastify application with all routes. Exported for inject-based tests.
 *
 * @returns The configured Fastify instance (not yet listening).
 */
export function buildApp(): FastifyInstance {
  const app = Fastify({ logger: true })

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
