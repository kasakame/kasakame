import { classifyError, WALLET_CODES } from '@kasakame/sdk'
import { isRecord } from '../../utils/isRecord'
import { WALLET_DISMISSAL_COPY, WALLET_REJECTION_COPY } from '../errors'
import { profileCache, settingsCache } from './accountCache'
import type { SignTxn } from './auth'
import { ensureSession, requireSession } from './auth'
import { backendFetch, backendUrl, readJson, statusFailure, withFailureLog } from './client'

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

interface AccountLoadInput {
  address: string
  chainId: string | undefined
  sign: (payload: string) => Promise<{ signature: Uint8Array; authenticatorData: Uint8Array }>
  signTxn?: SignTxn | undefined
  onFallback?: ((message: string) => void) | undefined
}

function settingsFromJson(json: Record<string, unknown>, address: string): UserSettings | undefined {
  const { notify_funded, notify_failed, theme } = json
  if (typeof notify_funded !== 'boolean' || typeof notify_failed !== 'boolean' || typeof theme !== 'string') return undefined
  return { address, notify_funded, notify_failed, theme }
}

function textField(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * Turn a sign-in failure into the right user copy: a wallet rejection is not a network problem.
 *
 * @param error Failure from `ensureSession`.
 * @param fallback Copy for every non-wallet failure; omit to keep the original error.
 * @returns The error to throw.
 */
function sessionFailure(error: unknown, fallback?: string): unknown {
  if (error instanceof Error && error.message === WALLET_REJECTION_COPY.signIn) return error
  if (classifyError(error).code === WALLET_CODES.dismissed) return new Error(WALLET_DISMISSAL_COPY, { cause: error })
  return fallback === undefined ? error : new Error(fallback, { cause: error })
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
export function fetchMyProfile(input: AccountLoadInput): Promise<MyProfile | null> {
  return withFailureLog('profile-load', () => requestMyProfile(input))
}

async function requestMyProfile({ address, chainId, sign, signTxn, onFallback }: AccountLoadInput): Promise<MyProfile | null> {
  const base = backendUrl()
  if (base === '' || address === '') return null
  const cached = profileCache.get(address)
  if (cached !== undefined) return cached
  try {
    await ensureSession({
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
    response = await backendFetch(`${base}/profiles/me`)
  } catch (error) {
    throw new Error('Could not load the profile. Check your connection and try again.', { cause: error })
  }
  requireSession(response, address)
  if (response.status === HTTP_NOT_FOUND) {
    profileCache.set(address, null)
    return null
  }
  if (!response.ok) throw new Error('Could not load the profile. Please try again.', { cause: statusFailure(response.status) })
  const json: unknown = await readJson(response, 'profile-load')
  if (!isRecord(json)) throw new Error('Could not load the profile. Please try again.')
  const profile: MyProfile = {
    address,
    display_name: textField(json.display_name),
    bio: textField(json.bio),
    avatar_cid: textField(json.avatar_cid),
    email: textField(json.email),
  }
  profileCache.set(address, profile)
  return profile
}

/**
 * Look up a creator's public display name; missing profiles, unconfigured backends, and failures return null.
 *
 * @param address Creator address.
 * @returns Display name, or null when unavailable.
 */
export async function fetchPublicDisplayName(address: string): Promise<string | null> {
  const base = backendUrl()
  if (base === '' || address === '') return null
  try {
    const response = await backendFetch(`${base}/profiles?address=${encodeURIComponent(address)}`)
    if (!response.ok) return null
    const json: unknown = await readJson(response)
    return isRecord(json) ? textField(json.display_name) : null
  } catch {
    return null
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
export function fetchSettings(input: AccountLoadInput): Promise<UserSettings | null> {
  return withFailureLog('settings-load', () => requestSettings(input))
}

async function requestSettings({ address, chainId, sign, signTxn, onFallback }: AccountLoadInput): Promise<UserSettings | null> {
  const base = backendUrl()
  if (base === '' || address === '') return null
  const cached = settingsCache.get(address)
  if (cached !== undefined) return cached
  try {
    await ensureSession({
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
    response = await backendFetch(`${base}/settings`)
  } catch (error) {
    throw new Error('Could not load settings. Check your connection and try again.', { cause: error })
  }
  requireSession(response, address)
  if (!response.ok) throw new Error('Could not load settings. Please try again.', { cause: statusFailure(response.status) })
  const json: unknown = await readJson(response, 'settings-load')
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
export function saveProfile(input: ProfileInput): Promise<MyProfile> {
  return withFailureLog('profile-save', () => requestSaveProfile(input))
}

async function requestSaveProfile({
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
  try {
    await ensureSession({
      baseUrl: base,
      address,
      chainId,
      sign,
      signTxn,
      onFallback,
      statement: 'Sign in to kasakame to manage your profile.',
      action: 'profile update',
    })
  } catch (error) {
    throw sessionFailure(error)
  }

  let response: Response
  try {
    response = await backendFetch(`${base}/profiles`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch (error) {
    throw new Error('Saving failed. Is the backend reachable?', { cause: error })
  }
  requireSession(response, address)
  if (response.status !== HTTP_OK) throw new Error('Saving failed. Try again.', { cause: statusFailure(response.status) })
  const json: unknown = await readJson(response, 'profile-save')
  if (!isRecord(json)) throw new Error('Saving failed. Try again.')
  const profile: MyProfile = {
    address,
    display_name: textField(json.display_name),
    bio: textField(json.bio),
    avatar_cid: textField(json.avatar_cid),
    email: textField(json.email),
  }
  profileCache.set(address, profile)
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
export function saveSettings(input: SettingsInput): Promise<UserSettings> {
  return withFailureLog('settings-save', () => requestSaveSettings(input))
}

async function requestSaveSettings({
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
  try {
    await ensureSession({
      baseUrl: base,
      address,
      chainId,
      sign,
      signTxn,
      onFallback,
      statement: 'Sign in to kasakame to manage your settings.',
      action: 'settings update',
    })
  } catch (error) {
    throw sessionFailure(error)
  }

  let response: Response
  try {
    response = await backendFetch(`${base}/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch (error) {
    throw new Error('Saving failed. Is the backend reachable?', { cause: error })
  }
  requireSession(response, address)
  if (response.status !== HTTP_OK) throw new Error('Saving failed. Try again.', { cause: statusFailure(response.status) })
  const json: unknown = await readJson(response, 'settings-save')
  if (!isRecord(json)) throw new Error('Saving failed. Try again.')
  const settings = settingsFromJson(json, address)
  if (settings === undefined) throw new Error('Saving failed. Try again.')
  settingsCache.set(address, settings)
  return settings
}
