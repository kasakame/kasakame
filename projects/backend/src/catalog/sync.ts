import type { Pool } from 'pg'
import { withTransaction } from '../db.ts'
import type { CatalogCampaign } from './schemas.ts'
import { getCatalogCampaign } from './store.ts'
import { buildCampaignUpdateFromHeader, logCampaignRefreshed } from './watcher/campaign.ts'
import type { CatalogChain } from './watcher/chain.ts'
import { loadCatalogRows } from './watcher/store.ts'
import { writeOnDemandUpdate } from './watcher/sync.ts'
import type { CampaignDeps } from './watcher/types.ts'

/** Dependencies for on-demand catalog synchronization. */
interface CatalogSyncerDeps extends CampaignDeps {
  pool: Pool
}

/** On-demand sync service that coalesces concurrent work per campaign app ID. */
interface CatalogSyncer {
  sync: (appId: bigint) => Promise<CatalogCampaign | null>
}

async function currentChainTimestamp(chain: CatalogChain): Promise<bigint> {
  const round = await chain.getIndexerRound()
  return chain.getBlockTimestamp(round)
}

async function refreshCatalogRow(appId: bigint, deps: CatalogSyncerDeps): Promise<boolean> {
  const key = appId.toString()
  const header = await deps.chain.fetchHeader(appId)
  if (header === null) return false
  const existing = (await loadCatalogRows(deps.pool, [key])).get(key)
  // Deleted apps clear their programs and unregister; an existing catalog row was verified before deletion.
  if (header.deleted) {
    if (existing === undefined) return false
  } else {
    if (!(await deps.chain.isRegistered(appId))) return false
    if ((await deps.chain.isDeploymentCampaign(appId)) !== true) return false
  }
  const update = await buildCampaignUpdateFromHeader(deps, appId, header, existing, {
    nowSeconds: await currentChainTimestamp(deps.chain),
    abortHint: false,
    lifecycle: [],
  })
  if (update === null) return false
  await withTransaction(deps.pool, async (client) => {
    await writeOnDemandUpdate(client, update, existing)
  })
  logCampaignRefreshed(deps.log, update.row, [])
  return true
}

async function refreshAndLoad(appId: bigint, deps: CatalogSyncerDeps): Promise<CatalogCampaign | null> {
  if (!(await refreshCatalogRow(appId, deps))) return null
  return getCatalogCampaign(appId.toString(), deps.pool)
}

/**
 * Create an on-demand catalog sync service sharing one in-flight refresh per campaign app ID.
 *
 * @param deps Postgres pool, chain reader, metadata loader, and logger.
 * @returns Sync service returning the refreshed visible campaign or null when absent or hidden.
 */
function createCatalogSyncer(deps: CatalogSyncerDeps): CatalogSyncer {
  const inFlight = new Map<string, Promise<CatalogCampaign | null>>()
  const sync = (appId: bigint): Promise<CatalogCampaign | null> => {
    const key = appId.toString()
    const active = inFlight.get(key)
    if (active !== undefined) return active
    const pending = refreshAndLoad(appId, deps).finally(() => {
      inFlight.delete(key)
    })
    inFlight.set(key, pending)
    return pending
  }
  return { sync }
}

export { createCatalogSyncer }
export type { CatalogSyncer, CatalogSyncerDeps }
