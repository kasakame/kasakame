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
import { bytesToBase64, HTTP_OK, HTTP_UNAUTHORIZED, postJson } from './client'

/**
 * Optional wallet sign-in: challenge, ARC-60 signature, transaction-proof fallback, and the cached session token.
 */

function challengeNonce(json: unknown, action: string): string {
  if (!isRecord(json) || typeof json.nonce !== 'string' || json.nonce === '') {
    throw new Error(`Could not start the ${action}. Try again.`)
  }
  return json.nonce
}

function sessionToken(json: unknown): string {
  if (!isRecord(json) || typeof json.token !== 'string' || json.token === '') {
    throw new Error('Sign-in failed. Try again.')
  }
  return json.token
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
    if (!(signed instanceof Uint8Array) || signed.length === 0) {
      throw new Error('Sign-in failed. Try again.')
    }
    return signed
  }
}

const sessions = new Map<string, string>()
let latestAddress: string | null = null
let globalGeneration = 0
const addressGenerations = new Map<string, number>()
const inFlight = new Map<string, Promise<string>>()

const PROOF_KINDS = ['arc60', 'txn'] as const
type ProofKind = (typeof PROOF_KINDS)[number]

function proofKind(input: SignIn): ProofKind {
  return input.signTxn === undefined ? 'arc60' : 'txn'
}

function inFlightKey(address: string, input: SignIn): string {
  return `${address}:${proofKind(input)}`
}

function clearInFlight(address?: string): void {
  if (address === undefined) {
    inFlight.clear()
    return
  }
  for (const kind of PROOF_KINDS) inFlight.delete(`${address}:${kind}`)
}

/**
 * Clear the cached session, the last requested address, and any in-flight sign-ins (wallet disconnect; tests).
 *
 * @param address When set, clear only that address's session and in-flight sign-ins.
 */
export function clearSession(address?: string): void {
  if (address === undefined) {
    sessions.clear()
    latestAddress = null
    globalGeneration += 1
    addressGenerations.clear()
    clearInFlight()
    return
  }
  sessions.delete(address)
  addressGenerations.set(address, (addressGenerations.get(address) ?? 0) + 1)
  clearInFlight(address)
}

/**
 * Clear the cached session for the request's address and fail when the backend rejects the token.
 *
 * @param response Backend response.
 * @param address Address the request was made for.
 */
export function requireSession(response: Response, address: string): void {
  if (response.status !== HTTP_UNAUTHORIZED) return
  clearSession(address)
  throw new Error(SESSION_COPY.expired)
}

const JWT_PAYLOAD_PART = 1
const BASE64_QUANTUM = 4
const MILLIS_PER_SECOND = 1000

/**
 * Whether a cached JWT is past its expiry; opaque tokens are left for the backend to reject.
 *
 * @param token Session token.
 * @returns True when the token carries an `exp` in the past.
 */
function sessionExpired(token: string): boolean {
  const payload = token.split('.')[JWT_PAYLOAD_PART]
  if (payload === undefined) return false
  try {
    // eslint-disable-next-line unicorn/prefer-string-replace-all -- the frontend TS lib predates replaceAll.
    const base64 = payload.replace(/-/gu, '+').replace(/_/gu, '/')
    const padded = base64.padEnd(Math.ceil(base64.length / BASE64_QUANTUM) * BASE64_QUANTUM, '=')
    const claims: unknown = JSON.parse(atob(padded))
    return isRecord(claims) && typeof claims.exp === 'number' && claims.exp * MILLIS_PER_SECOND <= Date.now()
  } catch {
    return false
  }
}

/**
 * Rethrow a wallet rejection as user copy; every other failure keeps its own error.
 *
 * @param error Failure from a sign-in attempt.
 */
function rethrowWalletRejection(error: unknown): never {
  const classified = classifyError(error)
  if (classified.code !== WALLET_CODES.rejected) throw error
  logError('wallet-sign', error)
  throw new Error(WALLET_REJECTION_COPY.signIn)
}

/**
 * Sign in with the wallet: challenge, ARC-60 signature over the SIWA request, verify.
 *
 * @param input Sign-in inputs.
 * @param input.baseUrl Backend base URL.
 * @param input.address Signer address for the challenge.
 * @param input.chainId CAIP-2 chain id for the SIWA request, if the network config provides one.
 * @param input.sign Wallet message signer (receives the base64 SIWA payload), returning raw signature bytes.
 * @param input.statement SIWA statement shown in the wallet.
 * @param input.action Action noun for user-facing messages.
 * @returns The session JWT.
 */
export async function signIn({ baseUrl, address, chainId, sign, statement, action }: SignIn): Promise<string> {
  const challenge = await postJson(`${baseUrl}/auth/challenge`, { address }, 'auth-challenge')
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
  const { signature, authenticatorData } = await sign(bytesToBase64(utf8Bytes(data)))
  const verified = await postJson(
    `${baseUrl}/auth/verify`,
    {
      address,
      data,
      authenticatorData: bytesToBase64(authenticatorData),
      signature: bytesToBase64(signature),
    },
    'auth-verify',
  )
  if (verified.status !== HTTP_OK) throw new Error('Sign-in failed. Try again.', { cause: verified.error })
  return sessionToken(verified.json)
}

/**
 * Cached session token: sign in on first use per address (one popup, keyed by address so switching wallets never reuses a token), ARC-60 first then the transaction proof fallback.
 *
 * @param input Sign-in inputs.
 * @returns The session JWT.
 */
export async function ensureSession(input: SignIn): Promise<string> {
  latestAddress = input.address
  const cached = sessions.get(input.address)
  if (cached !== undefined && !sessionExpired(cached)) return cached
  sessions.delete(input.address)

  const key = inFlightKey(input.address, input)
  const pending = inFlight.get(key)
  if (pending !== undefined) return pending

  const global = globalGeneration
  const addressGeneration = addressGenerations.get(input.address) ?? 0
  const request = signInWithFallback(input)
    .then((token) => {
      // Only the active address with its current generation may cache; late or cleared sign-ins must not overwrite it.
      if (
        global === globalGeneration &&
        addressGeneration === (addressGenerations.get(input.address) ?? 0) &&
        latestAddress === input.address
      ) {
        sessions.set(input.address, token)
      }
      return token
    })
    .catch((error: unknown) => {
      logDebug('auth-sign-in', error)
      rethrowWalletRejection(error)
    })
    .finally(() => {
      if (inFlight.get(key) === request) inFlight.delete(key)
    })
  inFlight.set(key, request)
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

async function signInWithFallback(input: SignIn): Promise<string> {
  try {
    return await signIn(input)
  } catch (error) {
    if (input.signTxn === undefined || !isCapabilityError(error)) throw error
    input.onFallback?.(TRANSACTION_FALLBACK_NOTICE)
    return await signInWithTransaction({
      baseUrl: input.baseUrl,
      address: input.address,
      signTxn: input.signTxn,
      action: input.action,
      getParams: input.getParams,
    })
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
  const encoded = new TextEncoder().encode(text)
  const bytes = new Uint8Array(encoded.length)
  bytes.set(encoded)
  return bytes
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
 * @returns The session JWT.
 */
export async function signInWithTransaction({ baseUrl, address, signTxn, action, getParams }: TxnSignIn): Promise<string> {
  const challenge = await postJson(`${baseUrl}/auth/challenge`, { address }, 'auth-challenge')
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
  const signed = await signTxn(algosdk.encodeUnsignedTransaction(unsigned))
  const verified = await postJson(
    `${baseUrl}/auth/verify-txn`,
    {
      address,
      signedTxn: bytesToBase64(signed),
    },
    'auth-verify-txn',
  )
  if (verified.status !== HTTP_OK) throw new Error('Sign-in failed. Try again.', { cause: verified.error })
  return sessionToken(verified.json)
}
