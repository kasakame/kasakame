import type { Static } from '@sinclair/typebox'
import { Type } from '@sinclair/typebox'
import { MAX_METADATA_CATEGORY } from '../schemas.ts'

const MAX_CATALOG_SEARCH = 100

const CatalogStatusSchema = Type.Union([Type.Literal('live'), Type.Literal('ended'), Type.Literal('deleted')])
const CatalogOutcomeSchema = Type.Union([Type.Literal('funded'), Type.Literal('failed'), Type.Literal('aborted'), Type.Literal('claimed')])
const CatalogStatusFilterSchema = Type.Union([
  Type.Literal('live'),
  Type.Literal('ended'),
  Type.Literal('deleted'),
  Type.Literal('funded'),
  Type.Literal('failed'),
])
const CatalogSortSchema = Type.Union([Type.Literal('newest'), Type.Literal('ending-soon'), Type.Literal('most-funded')])

const CatalogCampaignSchema = Type.Object(
  {
    app_id: Type.String(),
    creator: Type.String(),
    title: Type.String(),
    metadata_uri: Type.String(),
    description: Type.Union([Type.String(), Type.Null()]),
    category: Type.Union([Type.String(), Type.Null()]),
    image: Type.Union([Type.String(), Type.Null()]),
    goal: Type.String(),
    hard_cap: Type.Union([Type.String(), Type.Null()]),
    starts_at: Type.Union([Type.String(), Type.Null()]),
    deadline: Type.String(),
    status: CatalogStatusSchema,
    outcome: Type.Union([CatalogOutcomeSchema, Type.Null()]),
    raised: Type.String(),
    backer_count: Type.Integer({ minimum: 0 }),
    created_at: Type.String(),
    updated_at: Type.String(),
  },
  { additionalProperties: false },
)

const CatalogListResponseSchema = Type.Object(
  {
    campaigns: Type.Array(CatalogCampaignSchema),
    next_offset: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    synced_at: Type.Union([Type.String(), Type.Null()], {
      description: 'ISO 8601 timestamp of the last successful catalog watcher step, or null before any sync completes.',
    }),
    stale: Type.Boolean({
      description:
        'True when no successful watcher sync is recorded or the last sync is older than CATALOG_STALENESS_THRESHOLD_MS (1000..86400000 ms, default 300000).',
    }),
  },
  { additionalProperties: false },
)

const CatalogListQuerySchema = Type.Object(
  {
    limit: Type.Optional(Type.String({ format: 'catalog-limit' })),
    offset: Type.Optional(Type.String({ format: 'catalog-offset' })),
    status: Type.Optional(CatalogStatusFilterSchema),
    category: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_METADATA_CATEGORY, pattern: '\\S', format: 'single-line-text' })),
    search: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_CATALOG_SEARCH, pattern: '\\S', format: 'single-line-text' })),
    sort: Type.Optional(CatalogSortSchema),
  },
  { additionalProperties: false },
)

const CatalogParamsSchema = Type.Object({ appId: Type.String({ format: 'campaign-app-id' }) }, { additionalProperties: false })

type CatalogStatus = Static<typeof CatalogStatusSchema>
type CatalogOutcome = Static<typeof CatalogOutcomeSchema>
type CatalogCampaign = Static<typeof CatalogCampaignSchema>
type CatalogStatusFilter = Static<typeof CatalogStatusFilterSchema>
type CatalogSort = Static<typeof CatalogSortSchema>
type CatalogListQuery = Static<typeof CatalogListQuerySchema>

export { CatalogCampaignSchema, CatalogListQuerySchema, CatalogListResponseSchema, CatalogParamsSchema }
export type { CatalogCampaign, CatalogListQuery, CatalogOutcome, CatalogSort, CatalogStatus, CatalogStatusFilter }
