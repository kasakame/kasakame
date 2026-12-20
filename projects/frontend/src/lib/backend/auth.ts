import { classifyError, WALLET_CODES } from '@kasakame/sdk'
import type { StdSignDataResponse, StdSignMetadata } from '@txnlab/use-wallet'
import { ScopeType } from '@txnlab/use-wallet'
import type { useWallet } from '@txnlab/use-wallet-react'
import algosdk from 'algosdk'
import { canonify } from 'canonify'
import { isRecord } from '../../utils/isRecord'
import { getCaipChainIdFromViteEnvironment } from '../../utils/network/getAlgoClientConfigs'
import { algorand } from '../algorand'
import { SESSION_COPY, TRANSACTION_FALLBACK_NOTICE, WALLET_REJECTION_COPY } from '../errors'
import { logDebug, logError } from '../log'
import { backendFetch, backendUrl, bytesToBase64, HTTP_OK, HTTP_UNAUTHORIZED, postJson, readJson, statusFailure } from './client'

/**
 * Optional wallet sign-in: challenge, ARC-60 signature, transaction-proof fallback, and the HttpOnly cookie session.
 */

function challengeNonce(json: unknown, action: string): string {
  if (!isRecord(json) || typeof json.nonce !== 'string' || json.nonce === '') throw new Error(`Could not start the ${action}. Try again.`)
  return json.nonce
}

function confirmSignedIn(json: unknown, address: string): void {
  if (!isRecord(json) || json.address !== address) throw new Error('Sign-in failed. Try again.')
}

/**
 * Adapt the wallet `signData` hook to the raw-bytes signer the upload flows take; the single place defining the ARC-60 call shape.
 *
 * @param signData Wallet `signData` hook.
 * @returns Signer taking the base64 SIWA payload.
 */
export function adaptSignData(
  signData: (data: string, metadata: StdSignMetadata) => Promise<StdSignDataResponse>,
): (payload: string) => Promise<{ signature: Uint8Array; authenticatorData: Uint8Array }> {
  return (payload) =>
    signData(payload, { encoding: 'base64', scope: ScopeType.AUTH }).then((result) => ({
      signature: result.signature,
      authenticatorData: result.authenticatorData,
    }))
}

/** Transaction signer for wallets without message signing (universal sign-in fallback). */
export type SignTxn = (unsignedTxn: Uint8Array) => Promise<Uint8Array>

/** Inputs for a wallet sign-in (see `signIn`). */
export interface SignIn {
  baseUrl: string
  address: string
  chainId: string | undefined
  sign: (payload: string) => Promise<{ signature: Uint8Array; authenticatorData: Uint8Array }>
  /** Transaction signer for wallets without message signing (universal fallback, see `signInWithTransaction`). */
  signTxn?: SignTxn | undefined
  statement: string
  action: string
  /** Called before the transaction-based proof so the UI can explain the next wallet prompt. */
  onFallback?: ((message: string) => void) | undefined
  /** Suggested-params source for the transaction fallback (live algod values by default; injectable for tests). */
  getParams?: (() => Promise<algosdk.SuggestedParams>) | undefined
}

/** Wallet `signTransactions` hook shape, for `adaptSignTransaction` (type-only: erased at runtime). */
type WalletSignTransactions = ReturnType<typeof useWallet>['signTransactions']

/**
 * Adapt the wallet `signTransactions` hook to the signed-bytes signer the transaction proof takes; one unsigned transaction in, its signed bytes out, never broadcast.
 *
 * @param signTransactions Wallet `signTransactions` hook.
 * @returns Signer returning the signed transaction bytes.
 */
export function adaptSignTransaction(signTransactions: WalletSignTransactions): (unsignedTxn: Uint8Array) => Promise<Uint8Array> {
  return async (unsignedTxn) => {
    const [signed] = await signTransactions([unsignedTxn], [0])
    if (!(signed instanceof Uint8Array) || signed.length === 0) throw new Error('Sign-in failed. Try again.')
    return signed
  }
}

function abortable<T>(start: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return start()
  if (signal.aborted) return Promise.reject(new Error('Sign-in cancelled.'))
  const aborted = new Promise<never>((_resolve, reject) => {
    signal.addEventListener(
      'abort',
      () => {
        reject(new Error('Sign-in cancelled.'))
      },
      { once: true },
    )
  })
  return Promise.race([start(), aborted])
}

interface InFlightSignIn {
  request: Promise<void>
  controller: AbortController
}

let sessionAddress: string | null = null
let latestAddress: string | null = null
let logoutInFlight: Promise<void> | null = null
let globalGeneration = 0
const addressGenerations = new Map<string, number>()
const inFlight = new Map<string, InFlightSignIn>()
const sessionChecks = new Map<string, Promise<boolean>>()

function clearInFlight(address?: string): void {
  for (const [key, entry] of inFlight) {
    if (address !== undefined && !key.startsWith(`${address}:`)) continue
    entry.controller.abort()
    inFlight.delete(key)
  }
}

/**
 * Clear the cached session address and any in-flight sign-ins or session checks (wallet disconnect; tests).
 *
 * @param address When set, clear only that address's session and in-flight requests.
 */
export function clearSession(address?: string): void {
  if (address === undefined) {
    sessionAddress = null
    latestAddress = null
    globalGeneration += 1
    addressGenerations.clear()
    clearInFlight()
    sessionChecks.clear()
    return
  }
  if (sessionAddress === address) sessionAddress = null
  addressGenerations.set(address, (addressGenerations.get(address) ?? 0) + 1)
  clearInFlight(address)
  for (const key of sessionChecks.keys()) if (key.endsWith(`\n${address}`)) sessionChecks.delete(key)
}

/**
 * Clear the cached session for the request's address and fail when the backend rejects the cookie session.
 *
 * @param response Backend response.
 * @param address Address the request was made for.
 */
export function requireSession(response: Response, address: string): void {
  if (response.status !== HTTP_UNAUTHORIZED) return
  clearSession(address)
  throw new Error(SESSION_COPY.expired)
}

function checkIsCurrent(address: string, global: number, addressGeneration: number): boolean {
  return (
    global === globalGeneration &&
    addressGeneration === (addressGenerations.get(address) ?? 0) &&
    (latestAddress === null || latestAddress === address)
  )
}

interface SessionProbe {
  address: string | null
  definitive: boolean
}

const NO_SESSION: SessionProbe = { address: null, definitive: false }

async function readSessionAddress(baseUrl: string): Promise<SessionProbe> {
  try {
    const response = await backendFetch(`${baseUrl}/me`)
    if (response.status === HTTP_UNAUTHORIZED) return { address: null, definitive: true }
    if (response.status !== HTTP_OK) {
      logDebug('auth-session', statusFailure(response.status))
      return NO_SESSION
    }
    const json = await readJson(response, 'auth-session')
    if (isRecord(json) && typeof json.address === 'string' && json.address !== '') return { address: json.address, definitive: true }
    return NO_SESSION
  } catch (error) {
    logDebug('auth-session', error)
    return NO_SESSION
  }
}

/**
 * Check whether the backend cookie already holds a session for an address (`GET /me`).
 *
 * @param baseUrl Backend base URL.
 * @param address Connected wallet address.
 * @returns Resolves to true when the backend confirms a live session for that address.
 */
export async function checkSession(baseUrl: string, address: string): Promise<boolean> {
  if (baseUrl === '' || address === '') return false
  if (logoutInFlight !== null) await logoutInFlight
  const key = `${baseUrl}\n${address}`
  const pending = sessionChecks.get(key)
  if (pending !== undefined) return pending
  const global = globalGeneration
  const addressGeneration = addressGenerations.get(address) ?? 0
  const priorSession = sessionAddress
  const request = readSessionAddress(baseUrl)
    .then(async (probe) => {
      if (!checkIsCurrent(address, global, addressGeneration)) return false
      if (probe.address === address) {
        sessionAddress = address
        return true
      }
      if (probe.address !== null) {
        sessionAddress = null
        await sendLogout(baseUrl)
      } else if (probe.definitive && priorSession === address) sessionAddress = null
      return false
    })
    .finally(() => {
      if (sessionChecks.get(key) === request) sessionChecks.delete(key)
    })
  sessionChecks.set(key, request)
  return request
}

/**
 * Log a sign-in failure and rethrow wallet rejections as user copy; every other failure keeps its own error.
 *
 * @param error Failure from a sign-in attempt.
 */
function failSignIn(error: unknown): never {
  logDebug('auth-sign-in', error)
  const classified = classifyError(error)
  if (classified.code !== WALLET_CODES.rejected) throw error
  logError('wallet-sign', error)
  throw new Error(WALLET_REJECTION_COPY.signIn)
}

/**
 * Sign in with the wallet: challenge, ARC-60 signature over the SIWA request, verify the backend cookie.
 *
 * @param input Sign-in inputs.
 * @param input.baseUrl Backend base URL.
 * @param input.address Signer address for the challenge.
 * @param input.chainId CAIP-2 chain id for the SIWA request, if the network config provides one.
 * @param input.sign Wallet message signer (receives the base64 SIWA payload), returning raw signature bytes.
 * @param input.statement SIWA statement shown in the wallet.
 * @param input.action Action noun for user-facing messages.
 * @param signal Optional abort signal.
 * @returns Resolves when the session cookie is set.
 */
export async function signIn({ baseUrl, address, chainId, sign, statement, action }: SignIn, signal?: AbortSignal): Promise<void> {
  const challenge = await postJson(`${baseUrl}/auth/challenge`, { address }, 'auth-challenge', signal)
  if (challenge.status !== HTTP_OK) {
    throw new Error(`Could not start the ${action}. Is the backend reachable?`, { cause: challenge.error })
  }
  const nonce = challengeNonce(challenge.json, action)

  // The wallet requires canonical SIWA JSON; canonify of this plain object cannot fail.
  const data = canonify({
    domain: location.host,
    chain_id: chainId ?? getCaipChainIdFromViteEnvironment(),
    account_address: address,
    type: 'ed25519',
    uri: location.origin,
    version: '1',
    statement,
    nonce,
    'issued-at': new Date().toISOString(),
  })
  /* v8 ignore next - canonify of the plain sign-in object always returns a string. */
  if (data === undefined) throw new Error('Could not build the sign-in request.')
  const { signature, authenticatorData } = await abortable(() => sign(bytesToBase64(utf8Bytes(data))), signal)
  const verified = await postJson(
    `${baseUrl}/auth/verify`,
    {
      address,
      data,
      authenticatorData: bytesToBase64(authenticatorData),
      signature: bytesToBase64(signature),
    },
    'auth-verify',
    signal,
  )
  if (verified.status !== HTTP_OK) throw new Error('Sign-in failed. Try again.', { cause: verified.error })
  confirmSignedIn(verified.json, address)
}

/**
 * Ensure the backend cookie holds a session for the address: reuse a known session, await an in-flight check, or sign in once per address and proof path.
 *
 * @param input Sign-in inputs.
 * @returns Resolves when the session cookie is active.
 */
export async function ensureSession(input: SignIn): Promise<void> {
  if (logoutInFlight !== null) await logoutInFlight
  latestAddress = input.address
  const global = globalGeneration
  if (sessionAddress === input.address) return
  const check = sessionChecks.get(`${input.baseUrl}\n${input.address}`)
  if (check !== undefined && (await check)) return
  if (logoutInFlight !== null) await logoutInFlight
  if (globalGeneration !== global || latestAddress !== input.address) return
  if (sessionAddress === input.address) return

  const key = `${input.address}:${input.signTxn === undefined ? 'arc60' : 'txn'}`
  const pending = inFlight.get(key)
  if (pending !== undefined) return pending.request
  const addressGeneration = addressGenerations.get(input.address) ?? 0
  const controller = new AbortController()
  const request = signInWithFallback(input, controller.signal)
    .then(() => {
      // Only the active address with its current generation may become the known session.
      if (checkIsCurrent(input.address, global, addressGeneration)) sessionAddress = input.address
    })
    .catch(failSignIn)
    .finally(() => {
      if (inFlight.get(key)?.request === request) inFlight.delete(key)
    })
  inFlight.set(key, { request, controller })
  return request
}

// Wallet capability wording varies; match a capability term on either side of a failure phrase.
const CAPABILITY_TERMS = '(?:\\bsign(?:ing)? ?data\\b|\\barc-?60\\b|\\bmessage signing\\b)'
const CAPABILITY_FAILURES =
  "(?:\\bnot supported\\b|\\bunsupported\\b|\\bnot implemented\\b|\\bdoes(?:n't| not) support\\b|\\bonly supported\\b|\\b(?:not available|unavailable)\\b)"
const CAPABILITY_PATTERN = new RegExp(
  `${CAPABILITY_TERMS}[\\s\\S]*?${CAPABILITY_FAILURES}|${CAPABILITY_FAILURES}[\\s\\S]*?${CAPABILITY_TERMS}`,
  'iu',
)

async function signInWithFallback(input: SignIn, signal: AbortSignal): Promise<void> {
  try {
    await signIn(input, signal)
  } catch (error) {
    if (input.signTxn === undefined || !isCapabilityError(error)) throw error
    input.onFallback?.(TRANSACTION_FALLBACK_NOTICE)
    const { baseUrl, address, signTxn, action, getParams } = input
    await signInWithTransaction({ baseUrl, address, signTxn, action, getParams }, signal)
  }
}

function isCapabilityError(error: unknown): boolean {
  return error instanceof Error && CAPABILITY_PATTERN.test(error.message)
}

/**
 * UTF-8 bytes owned by this realm: globals like `TextEncoder` can come from another realm and fail the SDK's `instanceof Uint8Array` checks.
 *
 * @param text Text to encode.
 * @returns The bytes.
 */
function utf8Bytes(text: string): Uint8Array {
  return Uint8Array.from(new TextEncoder().encode(text))
}

/** Inputs for a transaction-signature sign-in (see `signInWithTransaction`). */
export interface TxnSignIn {
  baseUrl: string
  address: string
  signTxn: SignTxn
  action: string
  /** Suggested-params source (live algod values by default; injectable for tests). */
  getParams?: (() => Promise<algosdk.SuggestedParams>) | undefined
}

/**
 * Sign in with a zero self-payment: the wallet signs (never broadcasts) a payment carrying the challenge nonce in its note, and the backend verifies the signature.
 *
 * @param input Sign-in inputs.
 * @param input.baseUrl Backend base URL.
 * @param input.address Signer address for the challenge.
 * @param input.signTxn Transaction signer (receives the unsigned payment bytes), returning signed bytes.
 * @param input.action Action noun for user-facing messages.
 * @param input.getParams Suggested-params source (live algod values by default; injectable for tests).
 * @param signal Optional abort signal.
 * @returns Resolves when the session cookie is set.
 */
export async function signInWithTransaction(input: TxnSignIn, signal?: AbortSignal): Promise<void> {
  const { baseUrl, address, signTxn, action, getParams } = input
  const challenge = await postJson(`${baseUrl}/auth/challenge`, { address }, 'auth-challenge', signal)
  if (challenge.status !== HTTP_OK) {
    throw new Error(`Could not start the ${action}. Is the backend reachable?`, { cause: challenge.error })
  }
  const nonce = challengeNonce(challenge.json, action)
  const params = getParams === undefined ? await algorand.client.algod.getTransactionParams().do() : await getParams()
  const unsigned = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
    sender: address,
    receiver: address,
    amount: 0,
    // Mirrors the backend login note format (`kasakame login <domain> <nonce>`).
    note: utf8Bytes(`kasakame login ${location.host} ${nonce}`),
    // Zero fee keeps the signed login payment unbroadcastable; the backend rejects broadcastable parameters.
    suggestedParams: { ...params, fee: BigInt(0), flatFee: true },
  })
  const signed = await abortable(() => signTxn(algosdk.encodeUnsignedTransaction(unsigned)), signal)
  const verified = await postJson(
    `${baseUrl}/auth/verify-txn`,
    {
      address,
      signedTxn: bytesToBase64(signed),
    },
    'auth-verify-txn',
    signal,
  )
  if (verified.status !== HTTP_OK) throw new Error('Sign-in failed. Try again.', { cause: verified.error })
  confirmSignedIn(verified.json, address)
}

async function sendLogout(baseUrl: string): Promise<void> {
  try {
    const response = await backendFetch(`${baseUrl}/auth/logout`, { method: 'POST' })
    if (response.status !== HTTP_OK) logDebug('auth-logout', statusFailure(response.status))
  } catch (error) {
    logDebug('auth-logout', error)
  }
}

/**
 * Clear the local session and revoke the backend cookie session with `POST /auth/logout`, best effort.
 *
 * @param baseUrl Backend base URL; defaults to the configured URL.
 * @returns Resolves after the logout request settles.
 */
export function logout(baseUrl = backendUrl()): Promise<void> {
  const pending = [...inFlight.values()].map((entry) => entry.request.catch(() => undefined))
  clearSession()
  if (logoutInFlight !== null) return logoutInFlight
  if (baseUrl === '') return Promise.resolve()
  logoutInFlight = Promise.all(pending).then(async () => {
    await sendLogout(baseUrl)
    logoutInFlight = null
  })
  return logoutInFlight
}
