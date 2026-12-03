// eslint-disable-next-line import/no-restricted-paths -- type-only; the code union is part of the error class contract
import type { SdkErrorCode } from '../chain/error-codes.js'

/** Stable category of an SDK failure, driving retries and user-facing recovery. */
export type SdkErrorType =
  | 'validation'
  | 'wallet-rejected'
  | 'session'
  | 'registry-mismatch'
  | 'stale-proof'
  | 'routing'
  | 'chain-state'
  | 'not-found'
  | 'network'
  | 'unknown'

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
  /** Stable code, from the contract assert or the read absence registry. */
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
  readonly type: SdkErrorType
  readonly code?: SdkErrorCode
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
   * @param type The failure category.
   * @param message The original failure message.
   * @param options Optional code, operation context, diagnostics, cause, and raw details.
   */
  constructor(type: SdkErrorType, message: string, options: SdkErrorOptions = {}) {
    super(message)
    this.name = 'SdkError'
    this.type = type
    if (options.code !== undefined) this.code = options.code
    if (options.operation !== undefined) this.operation = options.operation
    if (options.appId !== undefined) this.appId = options.appId
    if (options.txId !== undefined) this.txId = options.txId
    if (options.pc !== undefined) this.pc = options.pc
    if (options.trace !== undefined) this.trace = options.trace
    if (options.cause !== undefined) this.cause = options.cause
    if (options.details !== undefined) this.details = options.details
  }
}
