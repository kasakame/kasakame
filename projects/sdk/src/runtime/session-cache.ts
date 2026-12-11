const resetters = new Set<() => void>()

/**
 * Register a cache reset to run when the SDK session changes.
 *
 * @param reset Cache clear function.
 */
export function registerSessionReset(reset: () => void): void {
  resetters.add(reset)
}

/** Clear every registered session-scoped cache. */
export function clearSessionCaches(): void {
  for (const reset of resetters) reset()
}
