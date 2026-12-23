import type { Pool } from 'pg'
import type { CatalogChain } from './chain.ts'
import type { WatcherRequestCounts } from './counts.ts'
import type { DeploymentIds } from './events.ts'
import type { MetadataFetchResult } from './metadata.ts'

/** Minimal logger surface used by the catalog watcher. */
interface WatcherLogger {
  debug: (details: Record<string, unknown>, message: string) => void
  info: (details: Record<string, unknown>, message: string) => void
  warn: (details: Record<string, unknown>, message: string) => void
  error: (details: Record<string, unknown>, message: string) => void
}

/** Summary of one catalog watcher step. */
interface WatcherStepResult {
  bootstrapped: boolean
  rounds: number
  campaigns: number
  checkpointRound: string | null
  indexerRound: string | null
  lockSkipped: boolean
}

/** Chain and metadata collaborators for one campaign refresh. */
interface CampaignDeps {
  chain: CatalogChain
  metadata: (uri: string, signal?: AbortSignal) => Promise<MetadataFetchResult>
  log: WatcherLogger
  signal?: AbortSignal
  counts?: WatcherRequestCounts
}

/** Dependencies for one catalog watcher step. */
interface CatalogWatcherDeps extends CampaignDeps, DeploymentIds {
  pool: Pool
}

export type { CampaignDeps, CatalogWatcherDeps, WatcherLogger, WatcherStepResult }
