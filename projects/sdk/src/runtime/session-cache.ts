/** A cache reset registered by a feature module. */
export type SessionCacheReset = () => void

const resetters = new Set<SessionCacheReset>()

/**
 * Register a cache reset to run when the SDK session changes.
 *
 * @param reset Cache clear function.
 */
export function registerSessionCache(reset: SessionCacheReset): void {
  resetters.add(reset)
}

/** Clear every registered session-scoped cache. */
export function clearSessionCaches(): void {
  for (const reset of resetters) reset()
}
