import { EVENTS } from '../events.js'
import { getSdkConfig } from '../runtime/config.js'
import { logEvent } from '../runtime/log.js'

/**
 * Poll the indexer until it has indexed at least the given round; reads right after a confirmed write can race it and return stale state.
 *
 * @param round The round the indexer must catch up to (inclusive).
 * @param timeoutMs Maximum time to wait before giving up. Defaults to 10s.
 * @param pollMs Delay between polls. Defaults to 250ms.
 * @returns A promise that resolves once the indexer has caught up, or after the timeout.
 */
export async function waitForIndexerRound(round: bigint, timeoutMs = 10_000, pollMs = 250): Promise<void> {
  const { indexer } = getSdkConfig().algorand.client
  const started = Date.now()
  const deadline = started + timeoutMs
  let attempts = 0
  let healthFailures = 0
  let lastIndexedRound: bigint | undefined
  let lastError: string | undefined
  logEvent(EVENTS.indexerWaitStart, { round: round.toString(), timeoutMs })
  while (Date.now() < deadline) {
    attempts += 1
    try {
      const health = await indexer.makeHealthCheck().do()
      lastIndexedRound = health.round
      if (health.round >= round) {
        logEvent(EVENTS.indexerWaitCaughtUp, {
          round: round.toString(),
          indexedRound: health.round.toString(),
          waitedMs: Date.now() - started,
        })
        return
      }
    } catch (error) {
      healthFailures += 1
      lastError = error instanceof Error ? error.message : String(error)
      if (healthFailures === 1) logEvent(EVENTS.indexerHealthFailed, { attempt: attempts, message: lastError })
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
  const status = await getSdkConfig().algorand.client.algod.status().do()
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
    logEvent(EVENTS.indexerWaitFailed, { message: error instanceof Error ? error.message : String(error) })
  }
}
