import type { BackendApp } from '../http.ts'
import { routeRateLimit } from '../rate-limit.ts'
import { BlockedAddressesResponseSchema } from '../schemas.ts'

const MODERATION_CACHE_CONTROL = 'public, max-age=30'

/**
 * Register the public moderation endpoint the browse catalog reads to hide blocked creators.
 *
 * @param app Fastify instance.
 */
function registerModerationRoutes(app: BackendApp): void {
  app.get(
    '/moderation/blocked-addresses',
    {
      config: { rateLimit: routeRateLimit() },
      schema: { response: { 200: BlockedAddressesResponseSchema } },
    },
    async (_request, reply) => {
      const { rows } = await app.pool.query<{ address: string }>('SELECT address FROM blocked_addresses ORDER BY address')
      reply.header('cache-control', MODERATION_CACHE_CONTROL)
      return { addresses: rows.map((row) => row.address) }
    },
  )
}

export { registerModerationRoutes }
