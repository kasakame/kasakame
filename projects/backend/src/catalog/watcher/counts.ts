/** Per-attempt counts of watcher-owned indexer and SDK requests. */
interface WatcherRequestCounts {
  indexerHealthChecks: number
  indexerBlockTimestampReads: number
  indexerTxSearchQueries: number
  indexerTxSearchPages: number
  indexerAbortHistoryPages: number
  indexerApplicationLookups: number
  sdkHeaderReads: number
  sdkPledgeReads: number
  sdkSpendReads: number
  sdkVaultBalanceReads: number
}

/**
 * Create zeroed request counters for one watcher attempt.
 *
 * @returns Fresh counters.
 */
function createWatcherRequestCounts(): WatcherRequestCounts {
  return {
    indexerHealthChecks: 0,
    indexerBlockTimestampReads: 0,
    indexerTxSearchQueries: 0,
    indexerTxSearchPages: 0,
    indexerAbortHistoryPages: 0,
    indexerApplicationLookups: 0,
    sdkHeaderReads: 0,
    sdkPledgeReads: 0,
    sdkSpendReads: 0,
    sdkVaultBalanceReads: 0,
  }
}

/**
 * Add one attempt's request counts into a running total.
 *
 * @param total Running total mutated in place.
 * @param delta Attempt counts to add.
 */
function addWatcherRequestCounts(total: WatcherRequestCounts, delta: WatcherRequestCounts): void {
  total.indexerHealthChecks += delta.indexerHealthChecks
  total.indexerBlockTimestampReads += delta.indexerBlockTimestampReads
  total.indexerTxSearchQueries += delta.indexerTxSearchQueries
  total.indexerTxSearchPages += delta.indexerTxSearchPages
  total.indexerAbortHistoryPages += delta.indexerAbortHistoryPages
  total.indexerApplicationLookups += delta.indexerApplicationLookups
  total.sdkHeaderReads += delta.sdkHeaderReads
  total.sdkPledgeReads += delta.sdkPledgeReads
  total.sdkSpendReads += delta.sdkSpendReads
  total.sdkVaultBalanceReads += delta.sdkVaultBalanceReads
}

export { addWatcherRequestCounts, createWatcherRequestCounts }
export type { WatcherRequestCounts }
