const STORAGE_PREFIX = 'kasakame.pendingRegistration'

/** Context that scopes a pending registration to one network, deployment, and creator. */
export interface PendingRegistrationScope {
  /** CAIP-2 network id. */
  network: string
  /** Registry app id; 0 when unconfigured. */
  registryAppId: bigint
  /** Creator address. */
  address: string
}

export interface PendingRegistration {
  appId: bigint
}

function storageKey(scope: PendingRegistrationScope): string {
  return `${STORAGE_PREFIX}:${scope.network}:${scope.registryAppId.toString()}:${scope.address}`
}

/**
 * Read the pending create-registration entry for this scope.
 *
 * @param scope Network, registry, and creator the entry belongs to.
 * @returns The pending entry, or null when absent or malformed.
 */
export function loadPendingRegistration(scope: PendingRegistrationScope): PendingRegistration | null {
  try {
    const raw = localStorage.getItem(storageKey(scope))
    if (raw === null) return null
    const stored: unknown = JSON.parse(raw)
    if (typeof stored !== 'object' || stored === null) return null
    const { appId } = stored as { appId?: unknown }
    if (typeof appId !== 'string') return null
    const id = BigInt(appId)
    return id > 0n ? { appId: id } : null
  } catch {
    return null
  }
}

/**
 * Persist the pending create-registration entry for this scope.
 *
 * @param scope Network, registry, and creator the entry belongs to.
 * @param appId The created campaign app id.
 * @returns True when the entry was written.
 */
export function savePendingRegistration(scope: PendingRegistrationScope, appId: bigint): boolean {
  try {
    localStorage.setItem(storageKey(scope), JSON.stringify({ appId: appId.toString() }))
    return true
  } catch {
    // Storage can be unavailable; the in-memory retry still works.
    return false
  }
}

/**
 * Remove the pending create-registration entry for this scope.
 *
 * @param scope Network, registry, and creator the entry belongs to.
 * @returns True when the entry was removed.
 */
export function clearPendingRegistration(scope: PendingRegistrationScope): boolean {
  try {
    localStorage.removeItem(storageKey(scope))
    return true
  } catch {
    // Storage can be unavailable; ignore it.
    return false
  }
}
