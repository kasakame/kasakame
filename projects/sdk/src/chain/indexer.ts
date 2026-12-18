import { classifyError } from '../errors.js'
import { EVENTS } from '../events.js'
import { getSdkConfig, rotateIndexer } from '../runtime/config.js'
import { logEvent } from '../runtime/log.js'

/**
 * Poll the indexer once for its current round; reports network failures so the caller can rotate.
 *
 * @returns The indexed round, or the failure message and whether it was a network failure.
 */
async function indexerHealth(): Promise<{ round: bigint } | { error: string; network: boolean }> {
  try {
    return await getSdkConfig().algorand.client.indexer.makeHealthCheck().do()
  } catch (error) {
    const classified = classifyError(error)
    return { error: classified.message, network: classified.type === 'network' }
  }
}

/**
 * Log the first health failure of a wait and rotate once on a network failure.
 *
 * @param health The failed health poll.
 * @param health.error Failure message.
 * @param health.network Whether the failure was a network error.
 * @param attempts Poll attempt number.
 * @param first Whether this is the waiter's first failure.
 * @returns The failure message.
 */
function recordHealthFailure(health: { error: string; network: boolean }, attempts: number, first: boolean): string {
  if (first) {
    logEvent(EVENTS.indexerHealthFailed, { attempt: attempts, message: health.error })
    // One rotation per waiter: keep the next endpoint busy long enough to catch up before moving on.
    if (health.network) rotateIndexer()
  }
  return health.error
}

/**
 * Poll the indexer until it has indexed at least the given round; reads right after a confirmed write can race it and return stale state.
 *
 * @param round The round the indexer must catch up to (inclusive).
 * @param timeoutMs Maximum time to wait before giving up. Defaults to 10s.
 * @param pollMs Delay between polls. Defaults to 250ms.
 * @returns A promise that resolves once the indexer has caught up, or after the timeout.
 */
export async function waitForIndexerRound(round: bigint, timeoutMs = 10_000, pollMs = 250): Promise<void> {
  // Fail fast when unconfigured instead of catching sdk-not-configured on every poll until timeout.
  getSdkConfig()
  const started = Date.now()
  const deadline = started + timeoutMs
  let attempts = 0
  let healthFailures = 0
  let lastIndexedRound: bigint | undefined
  let lastError: string | undefined
  logEvent(EVENTS.indexerWaitStart, { round: round.toString(), timeoutMs })
  while (Date.now() < deadline) {
    attempts += 1
    const health = await indexerHealth()
    if ('error' in health) {
      healthFailures += 1
      lastError = recordHealthFailure(health, attempts, healthFailures === 1)
    } else {
      lastIndexedRound = health.round
      if (health.round >= round) {
        logEvent(EVENTS.indexerWaitCaughtUp, {
          round: round.toString(),
          indexedRound: health.round.toString(),
          waitedMs: Date.now() - started,
        })
        return
      }
    }
    await new Promise((resolve) => {
      setTimeout(resolve, pollMs)
    })
  }
  logEvent(EVENTS.indexerTimeout, {
    round: round.toString(),
    ...(lastIndexedRound === undefined ? {} : { lastIndexedRound: lastIndexedRound.toString() }),
    timeoutMs,
    attempts,
    ...(lastError === undefined ? {} : { message: lastError }),
  })
}

/**
 * Wait until the indexer has applied everything algod has committed up to now (for writes whose confirmation round isn't available).
 *
 * @param timeoutMs Maximum time to wait before giving up. Defaults to 10s.
 * @param pollMs Delay between polls. Defaults to 250ms.
 * @returns A promise that resolves once the indexer has caught up, or after the timeout.
 */
export async function waitForIndexerCatchUp(timeoutMs = 10_000, pollMs = 250): Promise<void> {
  let status: { lastRound: bigint }
  try {
    status = await getSdkConfig().algorand.client.algod.status().do()
  } catch (error) {
    throw classifyError(error)
  }
  await waitForIndexerRound(status.lastRound, timeoutMs, pollMs)
}

/**
 * Wait for the indexer after a confirmed write; a read failure is not a write failure, so this never throws. The next read retries.
 *
 * @param timeoutMs Maximum time to wait before giving up. Defaults to 10s.
 * @param pollMs Delay between polls. Defaults to 250ms.
 */
export async function waitForIndexerCatchUpBestEffort(timeoutMs = 10_000, pollMs = 250): Promise<void> {
  try {
    await waitForIndexerCatchUp(timeoutMs, pollMs)
  } catch (error) {
    // The write is confirmed; the next read retries.
    logEvent(EVENTS.indexerWaitFailed, { message: classifyError(error).message })
  }
}
