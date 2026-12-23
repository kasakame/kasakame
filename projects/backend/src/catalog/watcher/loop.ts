import { DEFAULT_WATCHER_POLL_INTERVAL_MS } from '../../startup.ts'
import type { WatcherRequestCounts } from './counts.ts'
import { addWatcherRequestCounts, createWatcherRequestCounts } from './counts.ts'
import { getCatalogCounts, getCheckpoint } from './store.ts'
import { runCatalogWatcherStep } from './sync.ts'
import type { CatalogWatcherDeps, WatcherLogger, WatcherStepResult } from './types.ts'

const DEFAULT_WATCHER_HEARTBEAT_INTERVAL_MS = 60_000
const WATCHER_BACKOFF_CAP_MINUTES = 15
const MILLISECONDS_PER_MINUTE = 60_000
const WATCHER_BACKOFF_FACTOR = 2
const MAX_WATCHER_BACKOFF_MS = WATCHER_BACKOFF_CAP_MINUTES * MILLISECONDS_PER_MINUTE

/** Checkpoint and indexer positions included in watcher logs. */
interface WatcherProgress {
  checkpointRound: string | null
  indexerRound: string | null
  lag: string | null
}

/** Watcher progress plus catalog counts reported by heartbeats. */
interface WatcherStatus extends WatcherProgress {
  live: number
  metadataPending: number
}

/** Options for the watcher poll loop. */
interface WatcherLoopOptions {
  runStep: (counts: WatcherRequestCounts) => Promise<WatcherStepResult>
  readStatus: (counts: WatcherRequestCounts) => Promise<WatcherStatus>
  pollIntervalMs: number
  heartbeatIntervalMs: number
  signal: AbortSignal
  log: WatcherLogger
}

interface WatcherLoopState {
  consecutiveFailures: number
  skippedLockPolls: number
  lastProgress: WatcherProgress | undefined
  lastHeartbeatAt: number
  recentRequests: WatcherRequestCounts
}

// Keeps TypeScript from narrowing signal.aborted across awaited steps.
function isAborted(signal: AbortSignal): boolean {
  return signal.aborted
}

function waitForNextPoll(pollIntervalMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, pollIntervalMs)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function lagFrom(checkpointRound: string | null, indexerRound: string | null): string | null {
  if (checkpointRound === null || indexerRound === null) return null
  const lag = BigInt(indexerRound) - BigInt(checkpointRound)
  return (lag > 0n ? lag : 0n).toString()
}

function progressFromResult(result: WatcherStepResult): WatcherProgress {
  return {
    checkpointRound: result.checkpointRound,
    indexerRound: result.indexerRound,
    lag: lagFrom(result.checkpointRound, result.indexerRound),
  }
}

function progressFields(progress: WatcherProgress | undefined): WatcherProgress {
  if (progress === undefined) return { checkpointRound: null, indexerRound: null, lag: null }
  return { checkpointRound: progress.checkpointRound, indexerRound: progress.indexerRound, lag: progress.lag }
}

/**
 * Read the current watcher checkpoint, indexer head, lag, and catalog counts.
 *
 * @param deps Postgres pool, chain reader, and deployment ids.
 * @param counts Optional request counters for the indexer health check.
 * @returns Current watcher status.
 */
async function readWatcherStatus(deps: CatalogWatcherDeps, counts?: WatcherRequestCounts): Promise<WatcherStatus> {
  const [checkpoint, indexerRound, catalogCounts] = await Promise.all([
    getCheckpoint(deps.pool),
    deps.chain.getIndexerRound(counts),
    getCatalogCounts(deps.pool),
  ])
  const checkpointRound = checkpoint === null ? null : checkpoint.round.toString()
  const indexerRoundText = indexerRound.toString()
  return {
    checkpointRound,
    indexerRound: indexerRoundText,
    lag: lagFrom(checkpointRound, indexerRoundText),
    live: catalogCounts.live,
    metadataPending: catalogCounts.metadataPending,
  }
}

/**
 * Delay before retrying a failed watcher step: double the poll interval per consecutive failure, capped.
 *
 * @param pollIntervalMs Normal idle poll interval.
 * @param consecutiveFailures Consecutive failed step count, starting at one.
 * @returns Delay in milliseconds.
 */
function watcherRetryDelayMs(pollIntervalMs: number, consecutiveFailures: number): number {
  if (consecutiveFailures <= 1) return pollIntervalMs
  return Math.min(MAX_WATCHER_BACKOFF_MS, pollIntervalMs * WATCHER_BACKOFF_FACTOR ** (consecutiveFailures - 1))
}

function logLockSkip(log: WatcherLogger, skippedPolls: number, pollIntervalMs: number): void {
  if (skippedPolls === 1) {
    log.warn({ retryInMs: pollIntervalMs }, 'catalog watcher step skipped; advisory lock held')
  } else {
    log.debug({ skippedPolls, retryInMs: pollIntervalMs }, 'catalog watcher step skipped; advisory lock still held')
  }
}

function handleStepResult(
  options: WatcherLoopOptions,
  state: WatcherLoopState,
  result: WatcherStepResult,
  counts: WatcherRequestCounts,
): void {
  const { log } = options
  if (result.lockSkipped) {
    state.skippedLockPolls += 1
    logLockSkip(log, state.skippedLockPolls, options.pollIntervalMs)
    return
  }
  if (state.skippedLockPolls > 0) {
    log.info({ skippedPolls: state.skippedLockPolls }, 'catalog watcher lock acquired')
    state.skippedLockPolls = 0
  }
  state.consecutiveFailures = 0
  const progress = progressFromResult(result)
  state.lastProgress = progress
  if (result.bootstrapped || result.rounds > 0 || result.campaigns > 0) {
    log.info({ rounds: result.rounds, campaigns: result.campaigns, ...progress, ...counts }, 'catalog watcher step completed')
  } else {
    log.debug({ ...progress, ...counts }, 'catalog watcher step idle')
  }
}

function logStepFailure(options: WatcherLoopOptions, state: WatcherLoopState, error: unknown, counts: WatcherRequestCounts): void {
  state.consecutiveFailures += 1
  options.log.error(
    {
      err: error,
      consecutiveFailures: state.consecutiveFailures,
      retryInMs: watcherRetryDelayMs(options.pollIntervalMs, state.consecutiveFailures),
      ...progressFields(state.lastProgress),
      ...counts,
    },
    'catalog watcher step failed',
  )
}

async function maybeLogHeartbeat(options: WatcherLoopOptions, state: WatcherLoopState): Promise<void> {
  if (state.consecutiveFailures > 0) return
  const now = Date.now()
  if (now - state.lastHeartbeatAt < options.heartbeatIntervalMs) return
  state.lastHeartbeatAt = now
  const counts = createWatcherRequestCounts()
  try {
    const status = await options.readStatus(counts)
    // eslint-disable-next-line require-atomic-updates -- the watcher loop serializes heartbeats and owns state.
    state.lastProgress = status
    addWatcherRequestCounts(state.recentRequests, counts)
    options.log.info({ ...status, ...state.recentRequests }, 'catalog watcher heartbeat')
    state.recentRequests = createWatcherRequestCounts()
  } catch (error) {
    addWatcherRequestCounts(state.recentRequests, counts)
    options.log.warn({ err: error, heartbeatIntervalMs: options.heartbeatIntervalMs }, 'catalog watcher heartbeat failed')
  }
}

/**
 * Run the watcher loop until the signal aborts, logging step progress, heartbeats, lock skips, and failures.
 *
 * @param options Step runner, status probe, poll and heartbeat intervals, abort signal, and logger.
 */
async function runCatalogWatcherLoop(options: WatcherLoopOptions): Promise<void> {
  const state: WatcherLoopState = {
    consecutiveFailures: 0,
    skippedLockPolls: 0,
    lastProgress: undefined,
    lastHeartbeatAt: Date.now(),
    recentRequests: createWatcherRequestCounts(),
  }
  while (!isAborted(options.signal)) {
    const counts = createWatcherRequestCounts()
    try {
      const result = await options.runStep(counts)
      addWatcherRequestCounts(state.recentRequests, counts)
      handleStepResult(options, state, result, counts)
    } catch (error) {
      addWatcherRequestCounts(state.recentRequests, counts)
      if (isAborted(options.signal)) return
      logStepFailure(options, state, error, counts)
    }
    if (isAborted(options.signal)) return
    await maybeLogHeartbeat(options, state)
    if (isAborted(options.signal)) return
    const retryInMs =
      state.consecutiveFailures > 0 ? watcherRetryDelayMs(options.pollIntervalMs, state.consecutiveFailures) : options.pollIntervalMs
    await waitForNextPoll(retryInMs, options.signal)
  }
}

/**
 * Start the catalog watcher loop and return a stop function that aborts and awaits it.
 *
 * @param deps Watcher dependencies.
 * @param pollIntervalMs Delay between polls.
 * @param heartbeatIntervalMs Delay between status heartbeats.
 * @returns Stop function.
 */
function startCatalogWatcher(
  deps: CatalogWatcherDeps,
  pollIntervalMs = DEFAULT_WATCHER_POLL_INTERVAL_MS,
  heartbeatIntervalMs = DEFAULT_WATCHER_HEARTBEAT_INTERVAL_MS,
): () => Promise<void> {
  const controller = new AbortController()
  const loop = runCatalogWatcherLoop({
    runStep: (counts) => runCatalogWatcherStep({ ...deps, signal: controller.signal }, counts),
    readStatus: (counts) => readWatcherStatus(deps, counts),
    pollIntervalMs,
    heartbeatIntervalMs,
    signal: controller.signal,
    log: deps.log,
  })
  return async () => {
    controller.abort()
    await loop
  }
}

export { readWatcherStatus, runCatalogWatcherLoop, startCatalogWatcher, watcherRetryDelayMs }
export type { WatcherLoopOptions, WatcherProgress, WatcherStatus }
