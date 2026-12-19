import type { FastifyInstance } from 'fastify'
import { routeRateLimit } from '../rate-limit.ts'

const MODERATION_CACHE_CONTROL = 'public, max-age=30'

/**
 * Register the public moderation endpoint the browse catalog reads to hide blocked creators.
 *
 * @param app Fastify instance.
 */
function registerModerationRoutes(app: FastifyInstance): void {
  app.get('/moderation/blocked-addresses', { config: { rateLimit: routeRateLimit() } }, async (_request, reply) => {
    const { rows } = await app.pool.query<{ address: string }>('SELECT address FROM blocked_addresses ORDER BY address')
    reply.header('cache-control', MODERATION_CACHE_CONTROL)
    return { addresses: rows.map((row) => row.address) }
  })
}

export { registerModerationRoutes }
