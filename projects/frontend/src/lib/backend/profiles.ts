import { classifyError, WALLET_CODES } from '@kasakame/sdk'
import { SESSION_COPY, WALLET_DISMISSAL_COPY, WALLET_REJECTION_COPY } from '../errors'
import type { SignTxn } from './auth'
import { clearSession, ensureSession } from './auth'
import { backendUrl, HTTP_UNAUTHORIZED, isRecord, readJson } from './client'

const HTTP_OK = 200
const HTTP_NOT_FOUND = 404

/** A public creator profile as served by the backend; the email stays private. */
export interface UserProfile {
  address: string
  display_name: string | null
  bio: string | null
  avatar_cid: string | null
}

/** The owner's full profile, including the private email. */
export interface MyProfile extends UserProfile {
  email: string | null
}

/** Notification and display settings as served by the backend. */
export interface UserSettings {
  address: string
  notify_funded: boolean
  notify_failed: boolean
  theme: string
}

/** Inputs for saving a profile; omit a field to keep its stored value. */
export interface ProfileInput {
  address: string
  chainId: string | undefined
  sign: (payload: string) => Promise<{ signature: Uint8Array; authenticatorData: Uint8Array }>
  signTxn?: SignTxn | undefined
  /** Called before the transaction-based sign-in fallback. */
  onFallback?: ((message: string) => void) | undefined
  displayName?: string
  bio?: string
  avatarCid?: string
  email?: string
}

/** Inputs for saving settings (see `saveSettings`). */
export interface SettingsInput {
  address: string
  chainId: string | undefined
  sign: (payload: string) => Promise<{ signature: Uint8Array; authenticatorData: Uint8Array }>
  signTxn?: SignTxn | undefined
  /** Called before the transaction-based sign-in fallback. */
  onFallback?: ((message: string) => void) | undefined
  notifyFunded?: boolean
  notifyFailed?: boolean
  theme?: string
}

const cache = new Map<string, UserProfile | null>(),
  settingsCache = new Map<string, UserSettings | null>()

/**
 * Clear every cached profile, or one address's entry.
 *
 * @param address When set, drop only that address's cached profile.
 */
export function clearProfileCache(address?: string): void {
  if (address === undefined) cache.clear()
  else cache.delete(address)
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
function settingsFromJson(json: Record<string, unknown>, address: string): UserSettings | undefined {
  if (typeof json.notify_funded !== 'boolean' || typeof json.notify_failed !== 'boolean' || typeof json.theme !== 'string') return undefined
  return { address, notify_funded: json.notify_funded, notify_failed: json.notify_failed, theme: json.theme }
}

function textField(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * Clear the cached session and fail when the backend rejects the token.
 *
 * @param response Backend response.
 */
function requireSession(response: Response): void {
  if (response.status !== HTTP_UNAUTHORIZED) return
  clearSession()
  throw new Error(SESSION_COPY.expired)
}

/**
 * Turn a sign-in failure into the right user copy: a wallet rejection is not a network problem.
 *
 * @param error Failure from `ensureSession`.
 * @param fallback Copy for every non-wallet failure.
 * @returns The error to throw.
 */
function sessionFailure(error: unknown, fallback: string): Error {
  if (error instanceof Error && error.message === WALLET_REJECTION_COPY.signIn) return error
  if (classifyError(error).code === WALLET_CODES.dismissed) return new Error(WALLET_DISMISSAL_COPY)
  return new Error(fallback)
}

/**
 * Fetch a creator profile, cached per address (missing profiles cache as null). Null without a backend.
 *
 * @param address Wallet address.
 * @returns The profile, or null when unset or without a backend. Rejects when the load fails.
 */
export async function fetchProfile(address: string): Promise<UserProfile | null> {
  const base = backendUrl()
  if (base === '' || address === '') return null
  const cached = cache.get(address)
  if (cached !== undefined) return cached
  let response: Response
  try {
    response = await fetch(`${base}/profiles?address=${encodeURIComponent(address)}`)
  } catch {
    throw new Error('Could not load the profile. Check your connection and try again.')
  }
  if (response.status === HTTP_NOT_FOUND) {
    cache.set(address, null)
    return null
  }
  if (!response.ok) throw new Error('Could not load the profile. Please try again.')
  const json: unknown = await readJson(response)
  if (!isRecord(json)) throw new Error('Could not load the profile. Please try again.')
  const profile: UserProfile = {
    address,
    display_name: textField(json.display_name),
    bio: textField(json.bio),
    avatar_cid: textField(json.avatar_cid),
  }
  cache.set(address, profile)
  return profile
}

/**
 * Fetch the owner's full profile, including the private email, signing in first.
 *
 * @param input Fetch inputs.
 * @param input.address Backend address.
 * @param input.chainId CAIP-2 chain id for the SIWA request, if the network config provides one.
 * @param input.sign Wallet message signer (receives the base64 SIWA payload), returning raw signature bytes.
 * @param input.signTxn Transaction signer for wallets without message signing (universal sign-in fallback).
 * @param input.onFallback Called before the transaction-based sign-in fallback.
 * @returns The owner profile, or null when unset or without a backend. Rejects when the load fails.
 */
export async function fetchMyProfile({
  address,
  chainId,
  sign,
  signTxn,
  onFallback,
}: {
  address: string
  chainId: string | undefined
  sign: (payload: string) => Promise<{ signature: Uint8Array; authenticatorData: Uint8Array }>
  signTxn?: SignTxn | undefined
  onFallback?: ((message: string) => void) | undefined
}): Promise<MyProfile | null> {
  const base = backendUrl()
  if (base === '' || address === '') return null
  let token: string
  try {
    token = await ensureSession({
      baseUrl: base,
      address,
      chainId,
      sign,
      signTxn,
      onFallback,
      statement: 'Sign in to kasakame to manage your profile.',
      action: 'profile fetch',
    })
  } catch (error) {
    throw sessionFailure(error, 'Could not load the profile. Check your connection and try again.')
  }
  let response: Response
  try {
    response = await fetch(`${base}/profiles/me`, { headers: { authorization: `Bearer ${token}` } })
  } catch {
    throw new Error('Could not load the profile. Check your connection and try again.')
  }
  requireSession(response)
  if (response.status === HTTP_NOT_FOUND) return null
  if (!response.ok) throw new Error('Could not load the profile. Please try again.')
  const json: unknown = await readJson(response)
  if (!isRecord(json)) throw new Error('Could not load the profile. Please try again.')
  return {
    address,
    display_name: textField(json.display_name),
    bio: textField(json.bio),
    avatar_cid: textField(json.avatar_cid),
    email: textField(json.email),
  }
}

/**
 * Fetch the caller's settings, cached per address; null without a backend, signing in to share the session cache.
 *
 * @param input Fetch inputs.
 * @param input.address Backend address.
 * @param input.chainId CAIP-2 chain id for the SIWA request, if the network config provides one.
 * @param input.sign Wallet message signer (receives the base64 SIWA payload), returning raw signature bytes.
 * @param input.signTxn Transaction signer for wallets without message signing (universal sign-in fallback).
 * @param input.onFallback Called before the transaction-based sign-in fallback.
 * @returns The settings, or null without a backend. Rejects when the load fails.
 */
export async function fetchSettings({
  address,
  chainId,
  sign,
  signTxn,
  onFallback,
}: {
  address: string
  chainId: string | undefined
  sign: (payload: string) => Promise<{ signature: Uint8Array; authenticatorData: Uint8Array }>
  signTxn?: SignTxn | undefined
  onFallback?: ((message: string) => void) | undefined
}): Promise<UserSettings | null> {
  const base = backendUrl()
  if (base === '' || address === '') return null
  const cached = settingsCache.get(address)
  if (cached !== undefined) return cached
  let token: string
  try {
    token = await ensureSession({
      baseUrl: base,
      address,
      chainId,
      sign,
      signTxn,
      onFallback,
      statement: 'Sign in to kasakame to manage your settings.',
      action: 'settings fetch',
    })
  } catch (error) {
    throw sessionFailure(error, 'Could not load settings. Check your connection and try again.')
  }
  let response: Response
  try {
    response = await fetch(`${base}/settings`, { headers: { authorization: `Bearer ${token}` } })
  } catch {
    throw new Error('Could not load settings. Check your connection and try again.')
  }
  requireSession(response)
  if (!response.ok) throw new Error('Could not load settings. Please try again.')
  const json: unknown = await readJson(response)
  if (!isRecord(json)) throw new Error('Could not load settings. Please try again.')
  const settings = settingsFromJson(json, address)
  if (settings === undefined) throw new Error('Could not load settings. Please try again.')
  settingsCache.set(address, settings)
  return settings
}

function setProfileField(body: Record<string, unknown>, key: string, value: string | undefined): void {
  if (value !== undefined) body[key] = value === '' ? null : value
}

/**
 * Save the caller's profile (blanks clear), signing in first.
 *
 * @param input Save inputs.
 * @param input.address Backend address.
 * @param input.chainId CAIP-2 chain id for the SIWA request, if the network config provides one.
 * @param input.sign Wallet message signer (receives the base64 SIWA payload), returning raw signature bytes.
 * @param input.signTxn Transaction signer for wallets without message signing (universal sign-in fallback).
 * @param input.onFallback Called before the transaction-based sign-in fallback.
 * @param input.displayName Display name, blank clears; omit to keep.
 * @param input.bio Bio text, blank clears; omit to keep.
 * @param input.avatarCid Avatar CID, blank clears; omit to keep.
 * @param input.email Email address, blank clears; omit to keep.
 * @returns The saved profile.
 */
export async function saveProfile({
  address,
  chainId,
  sign,
  signTxn,
  onFallback,
  displayName,
  bio,
  avatarCid,
  email,
}: ProfileInput): Promise<MyProfile> {
  const body: Record<string, unknown> = {}
  setProfileField(body, 'display_name', displayName)
  setProfileField(body, 'bio', bio)
  setProfileField(body, 'avatar_cid', avatarCid)
  setProfileField(body, 'email', email)
  if (Object.keys(body).length === 0) throw new Error('Nothing to update.')

  const base = backendUrl()
  if (base === '') throw new Error('Profiles need the backend configured (VITE_BACKEND_URL).')
  const token = await ensureSession({
    baseUrl: base,
    address,
    chainId,
    sign,
    signTxn,
    onFallback,
    statement: 'Sign in to kasakame to manage your profile.',
    action: 'profile update',
  })

  let response: Response
  try {
    response = await fetch(`${base}/profiles`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('Saving failed. Is the backend reachable?')
  }
  requireSession(response)
  if (response.status !== HTTP_OK) throw new Error('Saving failed. Try again.')
  const json: unknown = await readJson(response)
  if (!isRecord(json)) throw new Error('Saving failed. Try again.')
  const profile: MyProfile = {
    address,
    display_name: textField(json.display_name),
    bio: textField(json.bio),
    avatar_cid: textField(json.avatar_cid),
    email: textField(json.email),
  }
  cache.set(address, {
    address,
    display_name: profile.display_name,
    bio: profile.bio,
    avatar_cid: profile.avatar_cid,
  })
  return profile
}

/**
 * Save the caller's settings (notify prefs and theme; undefined keeps current), signing in first.
 *
 * @param input Save inputs.
 * @param input.address Backend address.
 * @param input.chainId CAIP-2 chain id for the SIWA request, if the network config provides one.
 * @param input.sign Wallet message signer (receives the base64 SIWA payload), returning raw signature bytes.
 * @param input.signTxn Transaction signer for wallets without message signing (universal sign-in fallback).
 * @param input.onFallback Called before the transaction-based sign-in fallback.
 * @param input.notifyFunded Whether to notify on funded campaigns.
 * @param input.notifyFailed Whether to notify on failed campaigns.
 * @param input.theme Theme setting.
 * @returns The saved settings.
 */
export async function saveSettings({
  address,
  chainId,
  sign,
  signTxn,
  onFallback,
  notifyFunded,
  notifyFailed,
  theme,
}: SettingsInput): Promise<UserSettings> {
  const body: Record<string, unknown> = {}
  if (notifyFunded !== undefined) body.notify_funded = notifyFunded
  if (notifyFailed !== undefined) body.notify_failed = notifyFailed
  if (theme !== undefined) body.theme = theme
  if (Object.keys(body).length === 0) throw new Error('Nothing to update.')

  const base = backendUrl()
  if (base === '') throw new Error('Settings need the backend configured (VITE_BACKEND_URL).')
  const token = await ensureSession({
    baseUrl: base,
    address,
    chainId,
    sign,
    signTxn,
    onFallback,
    statement: 'Sign in to kasakame to manage your settings.',
    action: 'settings update',
  })

  let response: Response
  try {
    response = await fetch(`${base}/settings`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('Saving failed. Is the backend reachable?')
  }
  requireSession(response)
  if (response.status !== HTTP_OK) throw new Error('Saving failed. Try again.')
  const json: unknown = await readJson(response)
  if (!isRecord(json)) throw new Error('Saving failed. Try again.')
  const settings = settingsFromJson(json, address)
  if (settings === undefined) throw new Error('Saving failed. Try again.')
  settingsCache.set(address, settings)
  return settings
}
