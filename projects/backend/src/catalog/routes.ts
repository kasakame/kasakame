import type { BackendApp } from '../http.ts'
import { HTTP_NOT_FOUND, HTTP_SERVICE_UNAVAILABLE } from '../http.ts'
import { catalogSyncRateLimit, routeRateLimit } from '../rate-limit.ts'
import { ErrorResponseSchema } from '../schemas.ts'
import type { CatalogListQuery } from './schemas.ts'
import { CatalogCampaignSchema, CatalogListQuerySchema, CatalogListResponseSchema, CatalogParamsSchema } from './schemas.ts'
import type { CatalogListOptions } from './store.ts'
import { getCatalogCampaign, getCatalogFreshness, listCatalogCampaigns } from './store.ts'
import type { CatalogSyncer } from './sync.ts'

const DEFAULT_CATALOG_LIMIT = 24

/**
 * Convert validated catalog browse query strings into store options.
 *
 * @param query Validated query parameters.
 * @returns Store list options.
 */
function catalogListOptions(query: CatalogListQuery): CatalogListOptions {
  const options: CatalogListOptions = {
    limit: query.limit === undefined ? DEFAULT_CATALOG_LIMIT : Number(query.limit),
    offset: query.offset === undefined ? 0 : Number(query.offset),
    sort: query.sort ?? 'newest',
  }
  if (query.status !== undefined) options.status = query.status
  if (query.category !== undefined) options.category = query.category
  if (query.search !== undefined) options.search = query.search
  return options
}

/**
 * Register the public campaign catalog browse, detail, and on-demand sync endpoints.
 *
 * @param app Fastify instance.
 * @param catalogSyncer On-demand sync service, or undefined when chain reading is unconfigured.
 */
function registerCatalogRoutes(app: BackendApp, catalogSyncer: CatalogSyncer | undefined): void {
  app.get(
    '/campaigns',
    {
      config: { rateLimit: routeRateLimit() },
      schema: {
        summary: 'Browse the campaign catalog',
        description:
          'Lists visible catalog campaigns with paging, filters, and sorting, plus sync freshness. synced_at records the last successful watcher step and stale compares its age with CATALOG_STALENESS_THRESHOLD_MS (1000..86400000 ms, default 300000) using persisted database state only.',
        querystring: CatalogListQuerySchema,
        response: { 200: CatalogListResponseSchema },
      },
    },
    async (request) => {
      const [page, freshness] = await Promise.all([
        listCatalogCampaigns(catalogListOptions(request.query), app.pool),
        getCatalogFreshness(app.pool, app.config.catalogStalenessThresholdMs),
      ])
      return { ...page, ...freshness }
    },
  )

  app.get(
    '/campaigns/:appId',
    {
      config: { rateLimit: routeRateLimit() },
      schema: { params: CatalogParamsSchema, response: { 200: CatalogCampaignSchema, 404: ErrorResponseSchema } },
    },
    async (request, reply) => {
      const campaign = await getCatalogCampaign(request.params.appId, app.pool)
      if (campaign === null) {
        await reply.code(HTTP_NOT_FOUND).send({ error: 'campaign not found' })
        return
      }
      await reply.send(campaign)
    },
  )

  app.post(
    '/campaigns/:appId/sync',
    {
      config: { rateLimit: catalogSyncRateLimit() },
      schema: {
        summary: 'Refresh one campaign from chain',
        description:
          'Reads authoritative chain state, verifies non-deleted apps are registered in the Registry and match the Campaign program hash, and upserts the catalog row and CID references. Existing catalog rows for deleted apps skip registration and program-hash checks because deletion unregisters the app and clears its programs. Limited to 10 requests per minute per IP; concurrent requests for one appId share one in-flight refresh.',
        params: CatalogParamsSchema,
        response: {
          200: CatalogCampaignSchema,
          400: { ...ErrorResponseSchema, description: 'Invalid campaign app ID' },
          404: {
            ...ErrorResponseSchema,
            description: 'Unknown campaign, or a non-deleted campaign that is unregistered, not a deployment, or moderation-hidden',
          },
          429: {
            ...ErrorResponseSchema,
            description: 'Rate limit exceeded',
            headers: {
              'retry-after': { type: 'string', description: 'Seconds until the rate limit resets' },
              'x-ratelimit-limit': { type: 'string', description: 'Requests allowed per window' },
              'x-ratelimit-remaining': { type: 'string', description: 'Requests remaining in the window' },
              'x-ratelimit-reset': { type: 'string', description: 'Seconds until the window resets' },
            },
          },
          503: { ...ErrorResponseSchema, description: 'Chain reading is not configured' },
        },
      },
    },
    async (request, reply) => {
      if (catalogSyncer === undefined) {
        await reply.code(HTTP_SERVICE_UNAVAILABLE).send({ error: 'catalog sync is not configured' })
        return
      }
      const campaign = await catalogSyncer.sync(BigInt(request.params.appId))
      if (campaign === null) {
        await reply.code(HTTP_NOT_FOUND).send({ error: 'campaign not found' })
        return
      }
      await reply.send(campaign)
    },
  )
}

export { registerCatalogRoutes }
