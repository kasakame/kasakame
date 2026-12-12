import { clearSession } from './auth'
import type { UserProfile, UserSettings } from './profiles'

/** Cached public profiles keyed by address. */
export const profileCache = new Map<string, UserProfile | null>()

/** Cached settings keyed by address. */
export const settingsCache = new Map<string, UserSettings | null>()

/**
 * Clear every cached profile, or one address's entry.
 *
 * @param address When set, drop only that address's cached profile.
 */
export function clearProfileCache(address?: string): void {
  if (address === undefined) profileCache.clear()
  else profileCache.delete(address)
}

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
 * Clear the session and every cached account record on logout, disconnect, or account switch.
 *
 * @param address When set, clear only that address's session and cached records.
 */
export function clearAccountCaches(address?: string): void {
  clearSession(address)
  clearProfileCache(address)
  clearSettingsCache(address)
}
