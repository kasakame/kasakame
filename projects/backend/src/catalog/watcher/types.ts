import type { Pool } from 'pg'
import type { CatalogChain } from './chain.ts'
import type { MetadataFetchResult } from './metadata.ts'

/** Minimal logger surface used by the catalog watcher. */
interface WatcherLogger {
  info: (details: Record<string, unknown>, message: string) => void
  warn: (details: Record<string, unknown>, message: string) => void
  error: (details: Record<string, unknown>, message: string) => void
}

/** Chain and metadata collaborators for one campaign refresh. */
interface CampaignDeps {
  chain: CatalogChain
  metadata: (uri: string, signal?: AbortSignal) => Promise<MetadataFetchResult>
  log: WatcherLogger
  signal?: AbortSignal
}

/** Dependencies for one catalog watcher step. */
interface CatalogWatcherDeps extends CampaignDeps {
  pool: Pool
  registryAppId: bigint
  vaultAppId: bigint
}

export type { CampaignDeps, CatalogWatcherDeps, WatcherLogger }
