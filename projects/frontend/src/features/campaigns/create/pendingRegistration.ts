const STORAGE_KEY = 'kasakame.pendingRegistration'

export interface PendingRegistration {
  appId: bigint
  creator: string
}

/**
 * Read the pending create-registration entry.
 *
 * @returns The pending entry scoped to its creator, or null when absent or malformed.
 */
export function loadPendingRegistration(): PendingRegistration | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (raw === null) return null
    const stored: unknown = JSON.parse(raw)
    if (typeof stored !== 'object' || stored === null) return null
    const { appId, creator } = stored as { appId?: unknown; creator?: unknown }
    if (typeof appId !== 'string' || typeof creator !== 'string' || creator === '') return null
    const id = BigInt(appId)
    return id > 0n ? { appId: id, creator } : null
  } catch {
    return null
  }
}

/**
 * Persist the pending create-registration entry for the connected creator.
 *
 * @param pending The app id and creator address.
 * @returns True when the entry was written.
 */
export function savePendingRegistration(pending: PendingRegistration): boolean {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ appId: pending.appId.toString(), creator: pending.creator }))
    return true
  } catch {
    // Storage can be unavailable; the in-memory retry still works.
    return false
  }
}

/**
 * Remove the pending create-registration entry.
 *
 * @returns True when the entry was removed.
 */
export function clearPendingRegistration(): boolean {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
    return true
  } catch {
    // Storage can be unavailable; ignore it.
    return false
  }
}
