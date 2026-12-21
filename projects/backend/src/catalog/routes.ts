import type { BackendApp } from '../http.ts'
import { HTTP_NOT_FOUND } from '../http.ts'
import { routeRateLimit } from '../rate-limit.ts'
import { ErrorResponseSchema } from '../schemas.ts'
import type { CatalogListQuery } from './schemas.ts'
import { CatalogCampaignSchema, CatalogListQuerySchema, CatalogListResponseSchema, CatalogParamsSchema } from './schemas.ts'
import type { CatalogListOptions } from './store.ts'
import { getCatalogCampaign, listCatalogCampaigns } from './store.ts'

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
 * Register the public campaign catalog browse and detail endpoints.
 *
 * @param app Fastify instance.
 */
function registerCatalogRoutes(app: BackendApp): void {
  app.get(
    '/campaigns',
    {
      config: { rateLimit: routeRateLimit() },
      schema: { querystring: CatalogListQuerySchema, response: { 200: CatalogListResponseSchema } },
    },
    async (request) => listCatalogCampaigns(catalogListOptions(request.query), app.pool),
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
}

export { registerCatalogRoutes }
