import { NETWORK_CODES } from '../codes.js'
import { classifyError } from '../errors.js'

const FIRST_RETRY_DELAY_MS = 100
const SECOND_RETRY_DELAY_MS = 200
const RETRY_DELAYS_MS = [FIRST_RETRY_DELAY_MS, SECOND_RETRY_DELAY_MS] as const

/**
 * Whether a failure is a transient network condition worth retrying.
 *
 * @param error The caught failure.
 * @returns True for rate limits and server errors.
 */
function isTransient(error: unknown): boolean {
  const classified = classifyError(error)
  return (
    classified.type === 'network' &&
    (classified.code === NETWORK_CODES.rateLimited ||
      classified.code === NETWORK_CODES.serverError ||
      classified.code === NETWORK_CODES.timeout)
  )
}

/**
 * Retry rate-limited and 5xx failures with a short exponential backoff.
 *
 * @param run The read to attempt.
 * @returns The first successful result.
 */
export async function retryTransient<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run()
    } catch (error) {
      const delay = RETRY_DELAYS_MS[attempt]
      if (delay === undefined || !isTransient(error)) throw error
      const jitter = Math.random() * delay
      await new Promise<void>((resolve) => {
        setTimeout(resolve, delay + jitter)
      })
    }
  }
}
