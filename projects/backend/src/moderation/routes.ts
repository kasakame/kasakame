import type { FastifyInstance } from 'fastify'
import { routeRateLimit } from '../rate-limit.ts'

/**
 * Register the public moderation endpoint the browse catalog reads to hide blocked creators.
 *
 * @param app Fastify instance.
 */
function registerModerationRoutes(app: FastifyInstance): void {
  app.get('/moderation/blocked-addresses', { config: { rateLimit: routeRateLimit() } }, async () => {
    const { rows } = await app.pool.query<{ address: string }>('SELECT address FROM blocked_addresses ORDER BY address')
    return { addresses: rows.map((row) => row.address) }
  })
}

export { registerModerationRoutes }
