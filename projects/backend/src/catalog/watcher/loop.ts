import { DEFAULT_WATCHER_POLL_INTERVAL_MS } from '../../startup.ts'
import { runCatalogWatcherStep } from './sync.ts'
import type { CatalogWatcherDeps, WatcherLogger } from './types.ts'

/** Options for the watcher poll loop. */
interface WatcherLoopOptions {
  runStep: () => Promise<unknown>
  pollIntervalMs: number
  signal: AbortSignal
  log: WatcherLogger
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

/**
 * Run the watcher loop until the signal aborts, logging step failures and continuing.
 *
 * @param options Step runner, poll interval, abort signal, and logger.
 */
async function runCatalogWatcherLoop(options: WatcherLoopOptions): Promise<void> {
  while (!isAborted(options.signal)) {
    try {
      await options.runStep()
    } catch (error) {
      if (isAborted(options.signal)) return
      options.log.error({ err: error }, 'catalog watcher step failed')
    }
    if (isAborted(options.signal)) return
    await waitForNextPoll(options.pollIntervalMs, options.signal)
  }
}

/**
 * Start the catalog watcher loop and return a stop function that aborts and awaits it.
 *
 * @param deps Watcher dependencies.
 * @param pollIntervalMs Delay between polls.
 * @returns Stop function.
 */
function startCatalogWatcher(deps: CatalogWatcherDeps, pollIntervalMs = DEFAULT_WATCHER_POLL_INTERVAL_MS): () => Promise<void> {
  const controller = new AbortController()
  const loop = runCatalogWatcherLoop({
    runStep: () => runCatalogWatcherStep({ ...deps, signal: controller.signal }),
    pollIntervalMs,
    signal: controller.signal,
    log: deps.log,
  })
  return async () => {
    controller.abort()
    await loop
  }
}

export { runCatalogWatcherLoop, startCatalogWatcher }
export type { WatcherLoopOptions }
