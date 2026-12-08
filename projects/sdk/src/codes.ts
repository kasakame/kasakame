import type { ContractErrorCode } from './generated/contract-errors.js'
import {
  CONTRACT_ERROR_CODES_BY_METHOD,
  CONTRACT_CODES as GENERATED_CONTRACT_CODES,
  CONTRACT_ERROR_CODES as GENERATED_CONTRACT_ERROR_CODES,
} from './generated/contract-errors.js'

/** Contract code symbols for direct references. */
export const CONTRACT_CODES = GENERATED_CONTRACT_CODES

/** Every stable contract code, sorted and deduplicated. */
export const CONTRACT_ERROR_CODES = GENERATED_CONTRACT_ERROR_CODES

/** Contract names in the generated per-method error map. */
export type ContractName = keyof typeof CONTRACT_ERROR_CODES_BY_METHOD

/** ABI method names for one contract. */
export type ContractMethod<C extends ContractName> = keyof (typeof CONTRACT_ERROR_CODES_BY_METHOD)[C]

/** One contract and ABI method pair. */
export type ContractMethodRef = { [C in ContractName]: readonly [C, ContractMethod<C>] }[ContractName]

/** Stable validation error code. */
export const VALIDATION_CODES = {
  sdkNotConfigured: 'sdk-not-configured',
  missingBytecode: 'missing-bytecode',
} as const

/** Stable lookup error code. */
export const LOOKUP_CODES = {
  campaignNotFound: 'campaign-not-found',
  campaignNotIndexed: 'campaign-not-indexed',
  notACampaign: 'not-a-campaign',
  vaultBoxMissing: 'vault-box-missing',
} as const

/** Stable state error code. */
export const STATE_CODES = {
  missingRegistry: 'missing-registry',
  missingRefundWindow: 'missing-refund-window',
  missingSweepTarget: 'missing-sweep-target',
  invalidBox: 'invalid-box',
} as const

/** Stable registry error code. */
export const REGISTRY_CODES = {
  hashMismatch: 'hash-mismatch',
} as const

/** Stable wallet error code. */
export const WALLET_CODES = {
  rejected: 'rejected',
  dismissed: 'dismissed',
} as const

/** Stable session error code. */
export const SESSION_CODES = {
  notInitialized: 'not-initialized',
  expired: 'expired',
  disconnected: 'disconnected',
  noSigner: 'no-signer',
} as const

/** Stable network error code. */
export const NETWORK_CODES = {
  unreachable: 'unreachable',
  timeout: 'timeout',
  rateLimited: 'rate-limited',
  serverError: 'server-error',
} as const

/** Stable validation error code. */
export type ValidationErrorCode = (typeof VALIDATION_CODES)[keyof typeof VALIDATION_CODES]

/** Stable lookup error code. */
export type LookupErrorCode = (typeof LOOKUP_CODES)[keyof typeof LOOKUP_CODES]

/** Stable state error code. */
export type StateErrorCode = (typeof STATE_CODES)[keyof typeof STATE_CODES]

/** Stable registry error code. */
export type RegistryErrorCode = (typeof REGISTRY_CODES)[keyof typeof REGISTRY_CODES]

/** Stable wallet error code. */
export type WalletErrorCode = (typeof WALLET_CODES)[keyof typeof WALLET_CODES]

/** Stable session error code. */
export type SessionErrorCode = (typeof SESSION_CODES)[keyof typeof SESSION_CODES]

/** Stable network error code. */
export type NetworkErrorCode = (typeof NETWORK_CODES)[keyof typeof NETWORK_CODES]

/** Every client-side error family. */
export type SdkCodeFamily = 'validation' | 'lookup' | 'state' | 'registry' | 'wallet' | 'session' | 'network'

/** The error family derived from contract method references. */
export type DerivedErrorFamily = 'contract'

/** Every code a public `SdkError` can carry. */
export type SdkErrorCode =
  | ContractErrorCode
  | ValidationErrorCode
  | LookupErrorCode
  | StateErrorCode
  | RegistryErrorCode
  | WalletErrorCode
  | SessionErrorCode
  | NetworkErrorCode

/** Every validation code. */
export const VALIDATION_ERROR_CODES: readonly ValidationErrorCode[] = Object.values(VALIDATION_CODES)

/** Every lookup code. */
export const LOOKUP_ERROR_CODES: readonly LookupErrorCode[] = Object.values(LOOKUP_CODES)

/** Every state code. */
export const STATE_ERROR_CODES: readonly StateErrorCode[] = Object.values(STATE_CODES)

/** Every registry code. */
export const REGISTRY_ERROR_CODES: readonly RegistryErrorCode[] = Object.values(REGISTRY_CODES)

/** Every wallet code. */
export const WALLET_ERROR_CODES: readonly WalletErrorCode[] = Object.values(WALLET_CODES)

/** Every session code. */
export const SESSION_ERROR_CODES: readonly SessionErrorCode[] = Object.values(SESSION_CODES)

/** Every network code. */
export const NETWORK_ERROR_CODES: readonly NetworkErrorCode[] = Object.values(NETWORK_CODES)

/** Contract codes that only the campaign creator can trigger. */
export const CREATOR_ONLY_ERROR_CODES: readonly ContractErrorCode[] = [
  CONTRACT_CODES.onlyTheCampaignCreatorCanRegister,
  CONTRACT_CODES.onlyTheCampaignCreatorCanUnregister,
  CONTRACT_CODES.onlyTheCreatorCanClaim,
  CONTRACT_CODES.onlyTheCreatorCanDelete,
]

const CREATOR_ONLY_CODE_SET: ReadonlySet<SdkErrorCode> = new Set<SdkErrorCode>(CREATOR_ONLY_ERROR_CODES)

/**
 * Whether a code is a creator-only contract failure.
 *
 * @param code The public error code, when known.
 * @returns True for the creator-only contract codes.
 */
export function isCreatorOnlyErrorCode(code: SdkErrorCode | undefined): boolean {
  return code !== undefined && CREATOR_ONLY_CODE_SET.has(code)
}

/** Every public code, sorted. */
export const SDK_ERROR_CODES: readonly SdkErrorCode[] = [
  ...CONTRACT_ERROR_CODES,
  ...VALIDATION_ERROR_CODES,
  ...LOOKUP_ERROR_CODES,
  ...STATE_ERROR_CODES,
  ...REGISTRY_ERROR_CODES,
  ...WALLET_ERROR_CODES,
  ...SESSION_ERROR_CODES,
  ...NETWORK_ERROR_CODES,
].sort()

/** The generated codes for one ABI method. */
const CODES_BY_METHOD: Record<string, Record<string, readonly ContractErrorCode[]>> = CONTRACT_ERROR_CODES_BY_METHOD

/* v8 ignore next 3 -- typed contract and method names always exist in the generated map */
function codesFor(contract: string, method: string): readonly ContractErrorCode[] {
  return CODES_BY_METHOD[contract]?.[method] ?? []
}

/**
 * The generated codes for one ABI method.
 *
 * @param contract The contract name.
 * @param method The ABI method.
 * @returns The sorted contract codes.
 */
export function contractErrorsFor<C extends ContractName>(contract: C, method: ContractMethod<C>): readonly ContractErrorCode[] {
  return codesFor(contract, String(method))
}

/**
 * The union of the generated codes for several ABI methods, without duplicates.
 *
 * @param refs The contract and method pairs.
 * @returns The sorted contract codes.
 */
export function contractErrorsForMethods(refs: readonly ContractMethodRef[]): readonly ContractErrorCode[] {
  return [...new Set(refs.flatMap(([contract, method]) => codesFor(contract, method)))].sort()
}
