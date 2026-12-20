import { ownerGuards } from '../auth/guards.ts'
import type { BackendApp } from '../http.ts'
import { authenticatedAddress } from '../http.ts'
import { routeRateLimit } from '../rate-limit.ts'
import { ModerationResponseSchema, ReportBodySchema, ReportResponseSchema } from '../schemas.ts'
import { listBlockedAddresses, listHiddenCampaigns, reportCampaign } from './store.ts'

const MODERATION_CACHE_CONTROL = 'public, max-age=30'
const REPORT_BODY_LIMIT = 4_096

/**
 * Register the public moderation and authenticated campaign report endpoints.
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

  app.post(
    '/moderation/reports',
    {
      onRequest: ownerGuards(),
      bodyLimit: REPORT_BODY_LIMIT,
      schema: { body: ReportBodySchema, response: { 200: ReportResponseSchema } },
    },
    async (request) => {
      await reportCampaign(authenticatedAddress(request), request.body, app.pool)
      return { ok: true } as const
    },
  )
}

export { registerModerationRoutes }
