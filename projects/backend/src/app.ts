import type { FastifyInstance } from 'fastify'
import Fastify from 'fastify'
import { registerAuthRoutes } from './auth/routes.js'
import { HTTP_NO_CONTENT } from './http.js'
import { registerProfileRoutes } from './profiles/routes.js'
import { registerUploadRoutes } from './uploads/routes.js'

/**
 * Build the Fastify application with all routes. Exported for inject-based tests.
 *
 * @returns The configured Fastify instance (not yet listening).
 */
export function buildApp(): FastifyInstance {
  const app = Fastify({ logger: true })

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

  registerAuthRoutes(app)
  registerProfileRoutes(app)
  registerUploadRoutes(app)

  return app
}
