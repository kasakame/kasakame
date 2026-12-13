import { clearSession } from './auth'
import type { MyProfile, UserSettings } from './profiles'

/** Cached settings keyed by address. */
export const settingsCache = new Map<string, UserSettings | null>()

/** Cached owner profile keyed by address; null means the backend has no profile. */
export const profileCache = new Map<string, MyProfile | null>()

/**
 * Clear every cached settings entry, or one address's entry.
 *
 * @param address When set, drop only that address's cached settings.
 */
export function clearSettingsCache(address?: string): void {
  if (address === undefined) settingsCache.clear()
  else settingsCache.delete(address)
}

/**
 * Clear every cached profile, or one address's profile.
 *
 * @param address When set, drop only that address's cached profile.
 */
export function clearProfileCache(address?: string): void {
  if (address === undefined) profileCache.clear()
  else profileCache.delete(address)
}

/**
 * Clear the session and every cached account record on logout, disconnect, or account switch.
 *
 * @param address When set, clear only that address's session and cached records.
 */
export function clearAccountCaches(address?: string): void {
  clearSession(address)
  clearSettingsCache(address)
  clearProfileCache(address)
}
