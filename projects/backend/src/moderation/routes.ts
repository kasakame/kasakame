import type { BackendApp } from '../http.ts'
import { routeRateLimit } from '../rate-limit.ts'
import { ModerationResponseSchema } from '../schemas.ts'
import { listBlockedAddresses, listHiddenCampaigns } from './store.ts'

const MODERATION_CACHE_CONTROL = 'public, max-age=30'

/**
 * Register the public moderation endpoint the browse catalog reads to hide blocked creators and campaigns.
 *
 * @param app Fastify instance.
 */
function registerModerationRoutes(app: BackendApp): void {
  app.get(
    '/moderation/blocked-addresses',
    {
      config: { rateLimit: routeRateLimit() },
      schema: { response: { 200: ModerationResponseSchema } },
    },
    async (_request, reply) => {
      const [addresses, campaignIds] = await Promise.all([listBlockedAddresses(app.pool), listHiddenCampaigns(app.pool)])
      reply.header('cache-control', MODERATION_CACHE_CONTROL)
      return { addresses, campaign_ids: campaignIds }
    },
  )
}

export { registerModerationRoutes }
