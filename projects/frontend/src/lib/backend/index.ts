import { clearSession } from './auth'
import { clearProfileCache, clearSettingsCache } from './profiles'

export * from './auth'
export { backendUrl } from './client'
export * from './profiles'
export * from './uploads'

/**
 * Clear the session and every cached account record on logout, disconnect, or account switch.
 *
 * @param address When set, clear only that address's session and cached records.
 */
export function clearAccountCaches(address?: string): void {
  clearSession(address)
  clearProfileCache(address)
  clearSettingsCache(address)
}
