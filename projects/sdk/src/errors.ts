import type { ContractErrorCode } from './generated/contract-errors.js'
import { CONTRACT_ERROR_CODES, CONTRACT_ERRORS } from './generated/contract-errors.js'

export { CONTRACT_ERROR_CODES, CONTRACT_ERRORS } from './generated/contract-errors.js'
export type { ContractErrorCode } from './generated/contract-errors.js'

/** Stable category of an SDK failure, driving recovery and user-facing copy. */
export type SdkErrorType = 'contract' | 'lookup' | 'validation' | 'wallet' | 'session' | 'network' | 'registry' | 'state' | 'unknown'

/** SDK write operation that produced a failure. */
export type SdkOperation =
  | 'createCampaign'
  | 'registerCampaign'
  | 'verifyDeployment'
  | 'pledge'
  | 'cancelPledge'
  | 'refund'
  | 'claim'
  | 'deleteCampaign'
  | 'settleOpen'
  | 'releaseClaimed'
  | 'finalize'

/** SDK read operation that produced a failure. */
export type SdkReadOperation =
  | 'fetchChainTimestamp'
  | 'fetchCampaignHeader'
  | 'getCampaign'
  | 'listCampaigns'
  | 'fetchMyLeaves'
  | 'fetchMyPledge'
  | 'loadTree'
  | 'fetchPledges'
  | 'fetchSpends'
  | 'fetchVaultBox'
  | 'fetchVaultConfig'
  | 'fetchRegisteredCampaignIds'
  | 'enumerateCampaigns'
  | 'isRegistered'
  | 'verifyDeployment'

/** Every lookup code a public read can throw. */
export const LOOKUP_ERROR_CODES = ['campaign-not-found', 'campaign-not-indexed', 'not-a-campaign', 'vault-box-missing'] as const

/** Stable code for a read that could not resolve its resource. */
export type LookupErrorCode = (typeof LOOKUP_ERROR_CODES)[number]

/** Validation codes for caller input and SDK configuration. */
export const VALIDATION_ERROR_CODES = [
  'sdk-not-configured',
  'missing-bytecode',
  'invalid-title',
  'invalid-metadata',
  'invalid-goal',
  'invalid-deadline',
  'invalid-amount',
] as const

/** Stable code for caller input or SDK configuration. */
export type ValidationErrorCode = (typeof VALIDATION_ERROR_CODES)[number]

/** Wallet codes for rejection and dismissal. */
export const WALLET_ERROR_CODES = ['rejected', 'dismissed'] as const

/** Stable code for a wallet failure. */
export type WalletErrorCode = (typeof WALLET_ERROR_CODES)[number]

/** Session codes for a missing or expired wallet session. */
export const SESSION_ERROR_CODES = ['not-initialized', 'expired', 'disconnected', 'no-signer'] as const

/** Stable code for a wallet session failure. */
export type SessionErrorCode = (typeof SESSION_ERROR_CODES)[number]

/** Network codes for node and indexer transport failures. */
export const NETWORK_ERROR_CODES = ['unreachable', 'timeout', 'rate-limited', 'server-error'] as const

/** Stable code for a network failure. */
export type NetworkErrorCode = (typeof NETWORK_ERROR_CODES)[number]

/** Registry codes for deployment mismatch. */
export const REGISTRY_ERROR_CODES = ['hash-mismatch'] as const

/** Stable code for a registry failure. */
export type RegistryErrorCode = (typeof REGISTRY_ERROR_CODES)[number]

/** State codes for missing on-chain fields. */
export const STATE_ERROR_CODES = ['missing-registry', 'missing-refund-window', 'missing-sweep-target', 'invalid-box'] as const

/** Stable code for an on-chain state failure. */
export type StateErrorCode = (typeof STATE_ERROR_CODES)[number]

/** Every non-contract, non-lookup code family. */
export type ClientErrorCode =
  ValidationErrorCode | WalletErrorCode | SessionErrorCode | NetworkErrorCode | RegistryErrorCode | StateErrorCode

/** Every code a public `SdkError` can carry. */
export type SdkErrorCode = ContractErrorCode | LookupErrorCode | ClientErrorCode

/** Every public code, sorted. */
export const SDK_ERROR_CODES: readonly SdkErrorCode[] = [
  ...CONTRACT_ERROR_CODES,
  ...LOOKUP_ERROR_CODES,
  ...VALIDATION_ERROR_CODES,
  ...WALLET_ERROR_CODES,
  ...SESSION_ERROR_CODES,
  ...NETWORK_ERROR_CODES,
  ...REGISTRY_ERROR_CODES,
  ...STATE_ERROR_CODES,
].sort()

const TYPE_BY_CODE = new Map<SdkErrorCode, SdkErrorType>()
for (const code of CONTRACT_ERROR_CODES) TYPE_BY_CODE.set(code, 'contract')
for (const code of LOOKUP_ERROR_CODES) TYPE_BY_CODE.set(code, 'lookup')
for (const code of VALIDATION_ERROR_CODES) TYPE_BY_CODE.set(code, 'validation')
for (const code of WALLET_ERROR_CODES) TYPE_BY_CODE.set(code, 'wallet')
for (const code of SESSION_ERROR_CODES) TYPE_BY_CODE.set(code, 'session')
for (const code of NETWORK_ERROR_CODES) TYPE_BY_CODE.set(code, 'network')
for (const code of REGISTRY_ERROR_CODES) TYPE_BY_CODE.set(code, 'registry')
for (const code of STATE_ERROR_CODES) TYPE_BY_CODE.set(code, 'state')

/**
 * The source category for a code.
 *
 * @param code The public error code.
 * @returns The category that owns the code.
 */
export function typeForCode(code: SdkErrorCode): SdkErrorType {
  return TYPE_BY_CODE.get(code) ?? 'unknown'
}

/** Optional context attached to a classified failure. */
export interface SdkErrorContext {
  /** The read or write operation that failed. */
  operation?: SdkOperation | SdkReadOperation
  /** The campaign or other application the operation targeted. */
  appId?: bigint
  /** The transaction id the node reported, when known. */
  txId?: string
}

/** Constructor options for {@link SdkError}. */
export interface SdkErrorOptions extends SdkErrorContext {
  /** Stable code, from the contract assert or the SDK registry. */
  code?: SdkErrorCode
  /** Program counter reported by the contract logic error. */
  pc?: number
  /** TEAL lines around the failing program counter, capped for logging. */
  trace?: readonly string[]
  /** The original failure. */
  cause?: unknown
  /** Raw classifier input, kept for diagnostics and logging. */
  details?: unknown
}

/** Typed failure returned by SDK write helpers; the message is always the original failure text. */
export class SdkError extends Error {
  readonly code?: SdkErrorCode
  readonly type: SdkErrorType
  readonly operation?: SdkOperation | SdkReadOperation
  readonly appId?: bigint
  readonly txId?: string
  readonly pc?: number
  readonly trace?: readonly string[]
  readonly cause?: unknown
  readonly details?: unknown

  /**
   * Build a typed SDK failure.
   *
   * @param type The failure category when no code is present.
   * @param message The original failure message.
   * @param options Optional code, operation context, diagnostics, cause, and raw details.
   */
  constructor(type: SdkErrorType, message: string, options: SdkErrorOptions = {}) {
    super(message)
    this.name = 'SdkError'
    this.type = options.code === undefined ? type : typeForCode(options.code)
    if (options.code !== undefined) this.code = options.code
    if (options.operation !== undefined) this.operation = options.operation
    if (options.appId !== undefined) this.appId = options.appId
    if (options.txId !== undefined) this.txId = options.txId
    if (options.pc !== undefined) this.pc = options.pc
    if (options.trace !== undefined) this.trace = options.trace
    if (options.cause !== undefined) this.cause = options.cause
    if (options.details !== undefined) this.details = options.details
  }

  /**
   * Build a failure from a known code.
   *
   * @param code The public error code.
   * @param message The original failure message.
   * @param options Optional context and diagnostics.
   * @returns The typed failure.
   */
  static fromCode(code: SdkErrorCode, message: string, options: SdkErrorOptions = {}): SdkError {
    return new SdkError(typeForCode(code), message, { ...options, code })
  }

  /**
   * Build a failure from a category when no code is known.
   *
   * @param type The failure category.
   * @param message The original failure message.
   * @param options Optional context and diagnostics.
   * @returns The typed failure.
   */
  static fromType(type: SdkErrorType, message: string, options: SdkErrorOptions = {}): SdkError {
    return new SdkError(type, message, options)
  }
}

/** Why a lookup returned without data. */
export type LookupSkipReason = 'lookup' | 'not-indexed' | 'missing-box' | 'not-a-campaign'

interface LookupError {
  skip: LookupSkipReason
  message: (appId: bigint) => string
}

/** Public lookup code to its internal skip reason and developer message. */
export const LOOKUP_ERRORS: Readonly<Record<LookupErrorCode, LookupError>> = {
  'campaign-not-found': {
    skip: 'lookup',
    message: (appId) => `campaign ${appId.toString()} was not found`,
  },
  'campaign-not-indexed': {
    skip: 'not-indexed',
    message: (appId) => `campaign ${appId.toString()} is not indexed`,
  },
  'not-a-campaign': {
    skip: 'not-a-campaign',
    message: (appId) => `application ${appId.toString()} is not a campaign`,
  },
  'vault-box-missing': {
    skip: 'missing-box',
    message: (appId) => `campaign ${appId.toString()} has no vault box`,
  },
}

/**
 * Build the typed lookup failure for a read; the read boundary already logged the skip.
 *
 * @param operation The public read operation.
 * @param code The stable lookup code.
 * @param appId The application the read targeted.
 * @returns The typed lookup failure.
 */
export function lookupError(operation: SdkReadOperation, code: LookupErrorCode, appId: bigint): SdkError {
  return SdkError.fromCode(code, LOOKUP_ERRORS[code].message(appId), { operation, appId })
}

const STALE_PROOF_CODES: ReadonlySet<SdkErrorCode> = new Set(['stale-or-forged-frontier', 'proof-does-not-match-root'])

/**
 * Whether the failure is a stale proof that can be retried.
 *
 * @param error The classified failure.
 * @returns True for a stale contract proof.
 */
export function isStaleProof(error: SdkError): boolean {
  return error.code !== undefined && STALE_PROOF_CODES.has(error.code)
}

/**
 * Whether the failure can be retried through another route.
 *
 * @param error The classified failure.
 * @returns True for a lookup failure or a closed campaign.
 */
export function isReroutable(error: SdkError): boolean {
  return error.type === 'lookup' || error.code === 'campaign-is-not-open'
}

// Longest text first so a generic assert cannot win over a more specific one.
const MATCH_ERRORS = [...CONTRACT_ERRORS].sort(([left], [right]) => right.length - left.length)

/**
 * Resolve the stable contract code for a failure text.
 *
 * @param text The failure text, from the node, AlgoKit, or a simulate error.
 * @returns The contract code, or undefined for a non-contract failure.
 */
export function contractErrorCodeFor(text: string): ContractErrorCode | undefined {
  return MATCH_ERRORS.find(([message]) => text.includes(message))?.[1]
}

// The generated box accessor throws a plain Error; algod exposes no typed box-missing code.
const MISSING_BOX_PATTERN = /box not found/iu

/**
 * Whether a classified failure is the missing-box error the generated client throws.
 *
 * @param error The classified failure.
 * @returns True for the algod box-not-found message.
 */
export function isMissingBoxFailure(error: SdkError): boolean {
  return MISSING_BOX_PATTERN.test(error.message)
}
