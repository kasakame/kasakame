import type { FastifyReply, FastifyRequest } from 'fastify'
import { authenticate } from '../auth/session.ts'
import { RateLimitError } from '../errors.ts'
import type { BackendApp } from '../http.ts'
import { authenticatedAddress, HTTP_FORBIDDEN } from '../http.ts'
import {
  createIpRateLimitHook,
  createWalletRateLimitHook,
  ownerIpRateLimit,
  REPORT_RATE_MESSAGE,
  reportRateLimit,
  ROUTE_RATE_MESSAGE,
  routeRateLimit,
  secondsUntilUtcMidnight,
} from '../rate-limit.ts'
import { ModerationResponseSchema, ReportBodySchema, ReportResponseSchema } from '../schemas.ts'
import { isAddressBlocked } from '../uploads/abuse.ts'
import { listBlockedAddresses, listHiddenCampaigns, reportCampaign } from './store.ts'

const MODERATION_CACHE_CONTROL = 'public, max-age=30'
const REPORT_BODY_LIMIT = 4_096
const DAILY_REPORT_LIMIT_MESSAGE = 'Daily report limit reached. Try again tomorrow.'

/**
 * Reject campaign reports from blocked addresses after authentication.
 *
 * @param request Incoming request.
 * @param reply Outgoing reply.
 */
async function rejectBlockedReporter(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (await isAddressBlocked(authenticatedAddress(request), request.server.pool)) {
    await reply.code(HTTP_FORBIDDEN).send({ error: 'reports are disabled for this address' })
  }
}

/**
 * Register the public moderation and authenticated campaign report endpoints.
 *
 * @param app Fastify instance.
 */
function registerModerationRoutes(app: BackendApp): void {
  const limitReportsByIp = createIpRateLimitHook(ownerIpRateLimit(), ROUTE_RATE_MESSAGE)
  const limitReportsByWallet = createWalletRateLimitHook(reportRateLimit(), REPORT_RATE_MESSAGE)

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
      onRequest: [limitReportsByIp, authenticate, rejectBlockedReporter, limitReportsByWallet],
      bodyLimit: REPORT_BODY_LIMIT,
      schema: { body: ReportBodySchema, response: { 200: ReportResponseSchema } },
    },
    async (request, reply) => {
      const stored = await reportCampaign(authenticatedAddress(request), request.body, app.pool)
      if (!stored) {
        reply.header('retry-after', String(secondsUntilUtcMidnight()))
        throw new RateLimitError(DAILY_REPORT_LIMIT_MESSAGE)
      }
      return { ok: true } as const
    },
  )
}

export { registerModerationRoutes }
