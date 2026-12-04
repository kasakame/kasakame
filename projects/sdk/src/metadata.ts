/** Editable SDK vocabulary: events, codes, operations, roles, and the types derived from them. */

import type { ContractErrorCode } from './generated/contract-errors.js'
import { CONTRACT_CODES, CONTRACT_ERROR_CODES, CONTRACT_ERROR_CODES_BY_METHOD } from './generated/contract-errors.js'

/** One level per event; failure events derive warn or error from SdkError.type. */
export type FixedEventLevel = 'debug' | 'info' | 'warn' | 'error'

/** Event level, including failure events whose level depends on the classified error. */
export type EventLevel = FixedEventLevel | 'by-error-type'

/** Whether an event is an operation phase, a detail line, or a span boundary. */
export type EventKind = 'lifecycle' | 'detail' | 'span'

/** One SDK log event: frozen name, level, and kind. */
export interface EventSpec<Name extends string = string, Level extends EventLevel = EventLevel> {
  readonly name: Name
  readonly level: Level
  readonly kind: EventKind
}

/** Every event the SDK emits. */
export const EVENTS = {
  campaignCreateCompleted: { name: 'campaign.create.completed', level: 'info', kind: 'detail' },
  campaignCreateCreated: { name: 'campaign.create.created', level: 'info', kind: 'lifecycle' },
  campaignCreateFailed: { name: 'campaign.create.failed', level: 'by-error-type', kind: 'lifecycle' },
  campaignCreateRequested: { name: 'campaign.create.requested', level: 'debug', kind: 'lifecycle' },
  campaignDecodeInvalidBox: { name: 'campaign.decode.invalid-box', level: 'debug', kind: 'detail' },
  campaignDecodeInvalidStatus: { name: 'campaign.decode.invalid-status', level: 'warn', kind: 'detail' },
  campaignDeleteConfirmed: { name: 'campaign.delete.confirmed', level: 'info', kind: 'lifecycle' },
  campaignDeleteFailed: { name: 'campaign.delete.failed', level: 'by-error-type', kind: 'lifecycle' },
  campaignDeleteRequested: { name: 'campaign.delete.requested', level: 'debug', kind: 'lifecycle' },
  campaignHeader: { name: 'campaign.header', level: 'debug', kind: 'lifecycle' },
  campaignHeaderFailed: { name: 'campaign.header.failed', level: 'by-error-type', kind: 'lifecycle' },
  campaignHeaderSkipped: { name: 'campaign.header.skipped', level: 'debug', kind: 'lifecycle' },
  campaignRead: { name: 'campaign.read', level: 'debug', kind: 'lifecycle' },
  campaignReadFailed: { name: 'campaign.read.failed', level: 'by-error-type', kind: 'lifecycle' },
  campaignReadSkipped: { name: 'campaign.read.skipped', level: 'debug', kind: 'lifecycle' },
  campaignRecovered: { name: 'campaign.recovered', level: 'debug', kind: 'detail' },
  campaignRegisterFailed: { name: 'campaign.register.failed', level: 'by-error-type', kind: 'lifecycle' },
  campaignRegisterRegistered: { name: 'campaign.register.registered', level: 'info', kind: 'lifecycle' },
  campaignRegisterRequested: { name: 'campaign.register.requested', level: 'debug', kind: 'lifecycle' },
  campaignRegisterSkipped: { name: 'campaign.register.skipped', level: 'debug', kind: 'lifecycle' },
  campaignsEnumerate: { name: 'campaigns.enumerate', level: 'debug', kind: 'lifecycle' },
  campaignsEnumerateFailed: { name: 'campaigns.enumerate.failed', level: 'by-error-type', kind: 'lifecycle' },
  campaignsList: { name: 'campaigns.list', level: 'debug', kind: 'lifecycle' },
  campaignsListFailed: { name: 'campaigns.list.failed', level: 'by-error-type', kind: 'lifecycle' },
  campaignUnregisterConfirmed: { name: 'campaign.unregister.confirmed', level: 'info', kind: 'detail' },
  campaignUnregisterRequested: { name: 'campaign.unregister.requested', level: 'debug', kind: 'detail' },
  campaignUnregisterSkipped: { name: 'campaign.unregister.skipped', level: 'debug', kind: 'detail' },
  chainTimestamp: { name: 'chain.timestamp', level: 'debug', kind: 'lifecycle' },
  chainTimestampFailed: { name: 'chain.timestamp.failed', level: 'by-error-type', kind: 'lifecycle' },
  claimConfirmed: { name: 'claim.confirmed', level: 'info', kind: 'lifecycle' },
  claimFailed: { name: 'claim.failed', level: 'by-error-type', kind: 'lifecycle' },
  claimRequested: { name: 'claim.requested', level: 'debug', kind: 'lifecycle' },
  contractDiagnostic: { name: 'contract.diagnostic', level: 'debug', kind: 'detail' },
  deploymentFailed: { name: 'deployment.failed', level: 'by-error-type', kind: 'lifecycle' },
  deploymentSkipped: { name: 'deployment.skipped', level: 'debug', kind: 'lifecycle' },
  deploymentVerified: { name: 'deployment.verified', level: 'debug', kind: 'lifecycle' },
  feesMinimum: { name: 'fees.minimum', level: 'debug', kind: 'detail' },
  indexerHealthFailed: { name: 'indexer.health-failed', level: 'debug', kind: 'span' },
  indexerReplay: { name: 'indexer.replay', level: 'debug', kind: 'detail' },
  indexerTimeout: { name: 'indexer.timeout', level: 'warn', kind: 'span' },
  indexerWaitCaughtUp: { name: 'indexer.wait.caught-up', level: 'debug', kind: 'span' },
  indexerWaitFailed: { name: 'indexer.wait-failed', level: 'warn', kind: 'span' },
  indexerWaitStart: { name: 'indexer.wait.start', level: 'debug', kind: 'span' },
  leavesRead: { name: 'leaves.read', level: 'debug', kind: 'lifecycle' },
  leavesReadFailed: { name: 'leaves.read.failed', level: 'by-error-type', kind: 'lifecycle' },
  pledgeCancelConfirmed: { name: 'pledge.cancel.confirmed', level: 'info', kind: 'lifecycle' },
  pledgeCancelFailed: { name: 'pledge.cancel.failed', level: 'by-error-type', kind: 'lifecycle' },
  pledgeCancelProofRetry: { name: 'pledge.cancel.proof-retry', level: 'debug', kind: 'lifecycle' },
  pledgeCancelRequested: { name: 'pledge.cancel.requested', level: 'debug', kind: 'lifecycle' },
  pledgeConfirmed: { name: 'pledge.confirmed', level: 'info', kind: 'lifecycle' },
  pledgeFailed: { name: 'pledge.failed', level: 'by-error-type', kind: 'lifecycle' },
  pledgePrepared: { name: 'pledge.prepared', level: 'debug', kind: 'detail' },
  pledgeProofRetry: { name: 'pledge.proof-retry', level: 'debug', kind: 'lifecycle' },
  pledgeRead: { name: 'pledge.read', level: 'debug', kind: 'lifecycle' },
  pledgeReadFailed: { name: 'pledge.read.failed', level: 'by-error-type', kind: 'lifecycle' },
  pledgeRequested: { name: 'pledge.requested', level: 'debug', kind: 'lifecycle' },
  pledgesRead: { name: 'pledges.read', level: 'debug', kind: 'lifecycle' },
  pledgesReadFailed: { name: 'pledges.read.failed', level: 'by-error-type', kind: 'lifecycle' },
  refundConfirmed: { name: 'refund.confirmed', level: 'info', kind: 'lifecycle' },
  refundFailed: { name: 'refund.failed', level: 'by-error-type', kind: 'lifecycle' },
  refundPrepared: { name: 'refund.prepared', level: 'debug', kind: 'detail' },
  refundProofRetry: { name: 'refund.proof-retry', level: 'debug', kind: 'lifecycle' },
  refundRequested: { name: 'refund.requested', level: 'debug', kind: 'lifecycle' },
  refundReroute: { name: 'refund.reroute', level: 'debug', kind: 'detail' },
  registryIsRegistered: { name: 'registry.is-registered', level: 'debug', kind: 'lifecycle' },
  registryIsRegisteredFailed: { name: 'registry.is-registered.failed', level: 'by-error-type', kind: 'lifecycle' },
  registryIsRegisteredSkipped: { name: 'registry.is-registered.skipped', level: 'debug', kind: 'lifecycle' },
  registryScan: { name: 'registry.scan', level: 'debug', kind: 'lifecycle' },
  registryScanFailed: { name: 'registry.scan.failed', level: 'by-error-type', kind: 'lifecycle' },
  replayInvalid: { name: 'replay.invalid', level: 'warn', kind: 'detail' },
  sdkConfigured: { name: 'sdk.configured', level: 'info', kind: 'detail' },
  spendsRead: { name: 'spends.read', level: 'debug', kind: 'lifecycle' },
  spendsReadFailed: { name: 'spends.read.failed', level: 'by-error-type', kind: 'lifecycle' },
  treeCacheEvict: { name: 'tree.cache.evict', level: 'debug', kind: 'detail' },
  treeCacheHit: { name: 'tree.cache.hit', level: 'debug', kind: 'detail' },
  treeLoad: { name: 'tree.load', level: 'debug', kind: 'lifecycle' },
  treeLoadFailed: { name: 'tree.load.failed', level: 'by-error-type', kind: 'lifecycle' },
  vaultBox: { name: 'vault.box', level: 'debug', kind: 'lifecycle' },
  vaultBoxFailed: { name: 'vault.box.failed', level: 'by-error-type', kind: 'lifecycle' },
  vaultBoxMissing: { name: 'vault.box.missing', level: 'debug', kind: 'lifecycle' },
  vaultConfig: { name: 'vault.config', level: 'debug', kind: 'lifecycle' },
  vaultConfigFailed: { name: 'vault.config.failed', level: 'by-error-type', kind: 'lifecycle' },
  vaultFinalizeConfirmed: { name: 'vault.finalize.confirmed', level: 'info', kind: 'lifecycle' },
  vaultFinalizeFailed: { name: 'vault.finalize.failed', level: 'by-error-type', kind: 'lifecycle' },
  vaultFinalizeRequested: { name: 'vault.finalize.requested', level: 'debug', kind: 'lifecycle' },
  vaultReleaseClaimedConfirmed: { name: 'vault.release-claimed.confirmed', level: 'info', kind: 'lifecycle' },
  vaultReleaseClaimedFailed: { name: 'vault.release-claimed.failed', level: 'by-error-type', kind: 'lifecycle' },
  vaultReleaseClaimedRequested: { name: 'vault.release-claimed.requested', level: 'debug', kind: 'lifecycle' },
  vaultScan: { name: 'vault.scan', level: 'debug', kind: 'detail' },
  vaultSettleOpenConfirmed: { name: 'vault.settle-open.confirmed', level: 'info', kind: 'lifecycle' },
  vaultSettleOpenFailed: { name: 'vault.settle-open.failed', level: 'by-error-type', kind: 'lifecycle' },
  vaultSettleOpenRequested: { name: 'vault.settle-open.requested', level: 'debug', kind: 'lifecycle' },
} as const satisfies Record<string, EventSpec>

/** Every stable event name. */
export type SdkEventName = (typeof EVENTS)[keyof typeof EVENTS]['name']

/** An event with a fixed level; failure events use `logFailure` and are excluded. */
export type FixedEventSpec<Name extends SdkEventName = SdkEventName> = EventSpec<Name, FixedEventLevel>

/** A failure event whose level comes from the classified error. */
export type FailureEventSpec = EventSpec<SdkEventName, 'by-error-type'>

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

/** SDK-owned code symbols. */
export const SDK_CODES = {
  ...VALIDATION_CODES,
  ...LOOKUP_CODES,
  ...STATE_CODES,
  ...REGISTRY_CODES,
  ...WALLET_CODES,
  ...SESSION_CODES,
  ...NETWORK_CODES,
} as const

/** Every code symbol, including the generated contract codes. */
export const CODES = { ...SDK_CODES, ...CONTRACT_CODES } as const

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

/** Which logging surface an operation belongs to. */
export type OperationKind = 'read' | 'write' | 'deployment'

/** Operation-specific error codes by family; universal families are added by `operationErrorCodes`. */
export interface OperationErrors {
  validation?: readonly ValidationErrorCode[]
  lookup?: readonly LookupErrorCode[]
  contract?: readonly ContractErrorCode[]
  state?: readonly StateErrorCode[]
  registry?: readonly RegistryErrorCode[]
  wallet?: readonly WalletErrorCode[]
  session?: readonly SessionErrorCode[]
  network?: readonly NetworkErrorCode[]
}

/** Canonical family order for collection, docs, and tests. */
export const OPERATION_ERROR_FAMILIES = [
  'validation',
  'lookup',
  'contract',
  'state',
  'registry',
  'wallet',
  'session',
  'network',
] as const satisfies readonly (keyof OperationErrors)[]

/** The events one public operation can log; the operation key is the exported function name. */
export interface OperationEvents {
  /** Event logged before a send. */
  request?: FixedEventSpec
  /** Event logged when the operation succeeds. */
  success: FixedEventSpec
  /** Event logged when the operation fails. */
  failure: FailureEventSpec
  /** Event logged when the operation performs no work; `reason` says whether its context carries the reason. */
  skip?: { event: FixedEventSpec; reason: boolean }
  /** Event logged when a proof-carrying write rebuilds its proof after a concurrent write. */
  retry?: FixedEventSpec
}

/** One public operation and the events and errors it owns. */
export interface OperationEvent {
  readonly name: string
  readonly kind: OperationKind
  readonly events: OperationEvents
  readonly errors: OperationErrors
  readonly contract: readonly ContractMethodRef[]
}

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

/** Codes every operation can produce, declared once. */
export const UNIVERSAL_OPERATION_ERRORS = {
  validation: [CODES.sdkNotConfigured],
  network: [CODES.unreachable, CODES.timeout, CODES.rateLimited, CODES.serverError],
} as const satisfies OperationErrors

/** Codes every write operation can produce, declared once. */
export const WRITE_OPERATION_ERRORS = {
  wallet: [CODES.rejected, CODES.dismissed],
  session: [CODES.notInitialized, CODES.expired, CODES.disconnected, CODES.noSigner],
} as const satisfies OperationErrors

/** Flat universal codes, in family order. */
export const UNIVERSAL_OPERATION_ERROR_CODES: readonly SdkErrorCode[] = [
  ...UNIVERSAL_OPERATION_ERRORS.validation,
  ...UNIVERSAL_OPERATION_ERRORS.network,
]

/** Flat write-only codes, in family order. */
export const WRITE_OPERATION_ERROR_CODES: readonly SdkErrorCode[] = [...WRITE_OPERATION_ERRORS.wallet, ...WRITE_OPERATION_ERRORS.session]

/** Operation createCampaign. */
export const CREATE_CAMPAIGN = {
  name: 'createCampaign',
  kind: 'write',
  events: {
    request: EVENTS.campaignCreateRequested,
    success: EVENTS.campaignCreateCreated,
    failure: EVENTS.campaignCreateFailed,
  },
  errors: {
    validation: [CODES.missingBytecode],
    registry: [CODES.hashMismatch],
    contract: contractErrorsForMethods([
      ['Campaign', 'create'],
      ['Registry', 'register'],
    ]),
  },
  contract: [
    ['Campaign', 'create'],
    ['Registry', 'register'],
  ],
} as const satisfies OperationEvent

/** Operation registerCampaign. */
export const REGISTER_CAMPAIGN = {
  name: 'registerCampaign',
  kind: 'write',
  events: {
    request: EVENTS.campaignRegisterRequested,
    success: EVENTS.campaignRegisterRegistered,
    failure: EVENTS.campaignRegisterFailed,
    skip: { event: EVENTS.campaignRegisterSkipped, reason: true },
  },
  errors: {
    contract: contractErrorsForMethods([['Registry', 'register']]),
  },
  contract: [['Registry', 'register']],
} as const satisfies OperationEvent

/** Operation verifyDeployment. */
export const VERIFY_DEPLOYMENT = {
  name: 'verifyDeployment',
  kind: 'deployment',
  events: {
    success: EVENTS.deploymentVerified,
    failure: EVENTS.deploymentFailed,
    skip: { event: EVENTS.deploymentSkipped, reason: true },
  },
  errors: {
    validation: [CODES.missingBytecode],
    registry: [CODES.hashMismatch],
  },
  contract: [],
} as const satisfies OperationEvent

/** Operation pledge. */
export const PLEDGE = {
  name: 'pledge',
  kind: 'write',
  events: {
    request: EVENTS.pledgeRequested,
    success: EVENTS.pledgeConfirmed,
    failure: EVENTS.pledgeFailed,
    retry: EVENTS.pledgeProofRetry,
  },
  errors: {
    contract: contractErrorsForMethods([
      ['Campaign', 'pledge'],
      ['ClaimsVault', 'credit'],
    ]),
  },
  contract: [
    ['Campaign', 'pledge'],
    ['ClaimsVault', 'credit'],
  ],
} as const satisfies OperationEvent

/** Operation cancelPledge. */
export const CANCEL_PLEDGE = {
  name: 'cancelPledge',
  kind: 'write',
  events: {
    request: EVENTS.pledgeCancelRequested,
    success: EVENTS.pledgeCancelConfirmed,
    failure: EVENTS.pledgeCancelFailed,
    retry: EVENTS.pledgeCancelProofRetry,
  },
  errors: {
    contract: contractErrorsForMethods([['Campaign', 'cancelPledge']]),
  },
  contract: [['Campaign', 'cancelPledge']],
} as const satisfies OperationEvent

/** Operation refund. */
export const REFUND = {
  name: 'refund',
  kind: 'write',
  events: {
    request: EVENTS.refundRequested,
    success: EVENTS.refundConfirmed,
    failure: EVENTS.refundFailed,
    retry: EVENTS.refundProofRetry,
  },
  errors: {
    state: [CODES.invalidBox],
    contract: contractErrorsForMethods([
      ['Campaign', 'refund'],
      ['ClaimsVault', 'refund'],
    ]),
  },
  contract: [
    ['Campaign', 'refund'],
    ['ClaimsVault', 'refund'],
  ],
} as const satisfies OperationEvent

/** Operation claim. */
export const CLAIM = {
  name: 'claim',
  kind: 'write',
  events: {
    request: EVENTS.claimRequested,
    success: EVENTS.claimConfirmed,
    failure: EVENTS.claimFailed,
  },
  errors: {
    contract: contractErrorsForMethods([['Campaign', 'claim']]),
  },
  contract: [['Campaign', 'claim']],
} as const satisfies OperationEvent

/** Operation deleteCampaign. */
export const DELETE_CAMPAIGN = {
  name: 'deleteCampaign',
  kind: 'write',
  events: {
    request: EVENTS.campaignDeleteRequested,
    success: EVENTS.campaignDeleteConfirmed,
    failure: EVENTS.campaignDeleteFailed,
  },
  errors: {
    state: [CODES.missingRegistry, CODES.missingRefundWindow, CODES.missingSweepTarget],
    contract: contractErrorsForMethods([
      ['Registry', 'unregister'],
      ['Campaign', 'delete'],
    ]),
  },
  contract: [
    ['Registry', 'unregister'],
    ['Campaign', 'delete'],
  ],
} as const satisfies OperationEvent

/** Operation settleOpen. */
export const SETTLE_OPEN = {
  name: 'settleOpen',
  kind: 'write',
  events: {
    request: EVENTS.vaultSettleOpenRequested,
    success: EVENTS.vaultSettleOpenConfirmed,
    failure: EVENTS.vaultSettleOpenFailed,
  },
  errors: {
    contract: contractErrorsForMethods([['ClaimsVault', 'settleOpen']]),
  },
  contract: [['ClaimsVault', 'settleOpen']],
} as const satisfies OperationEvent

/** Operation releaseClaimed. */
export const RELEASE_CLAIMED = {
  name: 'releaseClaimed',
  kind: 'write',
  events: {
    request: EVENTS.vaultReleaseClaimedRequested,
    success: EVENTS.vaultReleaseClaimedConfirmed,
    failure: EVENTS.vaultReleaseClaimedFailed,
  },
  errors: {
    contract: contractErrorsForMethods([['ClaimsVault', 'releaseClaimed']]),
  },
  contract: [['ClaimsVault', 'releaseClaimed']],
} as const satisfies OperationEvent

/** Operation finalize. */
export const FINALIZE = {
  name: 'finalize',
  kind: 'write',
  events: {
    request: EVENTS.vaultFinalizeRequested,
    success: EVENTS.vaultFinalizeConfirmed,
    failure: EVENTS.vaultFinalizeFailed,
  },
  errors: {
    state: [CODES.invalidBox],
    contract: contractErrorsForMethods([['ClaimsVault', 'finalize']]),
  },
  contract: [['ClaimsVault', 'finalize']],
} as const satisfies OperationEvent

/** Operation fetchChainTimestamp. */
export const FETCH_CHAIN_TIMESTAMP = {
  name: 'fetchChainTimestamp',
  kind: 'read',
  events: {
    success: EVENTS.chainTimestamp,
    failure: EVENTS.chainTimestampFailed,
  },
  errors: {},
  contract: [],
} as const satisfies OperationEvent

/** Operation fetchCampaignHeader. */
export const FETCH_CAMPAIGN_HEADER = {
  name: 'fetchCampaignHeader',
  kind: 'read',
  events: {
    success: EVENTS.campaignHeader,
    failure: EVENTS.campaignHeaderFailed,
    skip: { event: EVENTS.campaignHeaderSkipped, reason: true },
  },
  errors: {
    lookup: [CODES.campaignNotFound, CODES.campaignNotIndexed],
    state: [CODES.invalidBox],
  },
  contract: [],
} as const satisfies OperationEvent

/** Operation fetchCampaign. */
export const FETCH_CAMPAIGN = {
  name: 'fetchCampaign',
  kind: 'read',
  events: {
    success: EVENTS.campaignRead,
    failure: EVENTS.campaignReadFailed,
    skip: { event: EVENTS.campaignReadSkipped, reason: true },
  },
  errors: {
    lookup: [CODES.campaignNotFound, CODES.campaignNotIndexed, CODES.notACampaign],
    state: [CODES.invalidBox],
  },
  contract: [],
} as const satisfies OperationEvent

/** Operation listCampaigns. */
export const LIST_CAMPAIGNS = {
  name: 'listCampaigns',
  kind: 'read',
  events: {
    success: EVENTS.campaignsList,
    failure: EVENTS.campaignsListFailed,
  },
  errors: {
    state: [CODES.invalidBox],
  },
  contract: [],
} as const satisfies OperationEvent

/** Operation fetchMyLeaves. */
export const FETCH_MY_LEAVES = {
  name: 'fetchMyLeaves',
  kind: 'read',
  events: {
    success: EVENTS.leavesRead,
    failure: EVENTS.leavesReadFailed,
  },
  errors: {},
  contract: [],
} as const satisfies OperationEvent

/** Operation fetchMyPledgeTotal. */
export const FETCH_MY_PLEDGE_TOTAL = {
  name: 'fetchMyPledgeTotal',
  kind: 'read',
  events: {
    success: EVENTS.pledgeRead,
    failure: EVENTS.pledgeReadFailed,
  },
  errors: {},
  contract: [],
} as const satisfies OperationEvent

/** Operation loadTree. */
export const LOAD_TREE = {
  name: 'loadTree',
  kind: 'read',
  events: {
    success: EVENTS.treeLoad,
    failure: EVENTS.treeLoadFailed,
  },
  errors: {},
  contract: [],
} as const satisfies OperationEvent

/** Operation fetchPledges. */
export const FETCH_PLEDGES = {
  name: 'fetchPledges',
  kind: 'read',
  events: {
    success: EVENTS.pledgesRead,
    failure: EVENTS.pledgesReadFailed,
  },
  errors: {},
  contract: [],
} as const satisfies OperationEvent

/** Operation fetchSpends. */
export const FETCH_SPENDS = {
  name: 'fetchSpends',
  kind: 'read',
  events: {
    success: EVENTS.spendsRead,
    failure: EVENTS.spendsReadFailed,
  },
  errors: {},
  contract: [],
} as const satisfies OperationEvent

/** Operation fetchVaultBox. */
export const FETCH_VAULT_BOX = {
  name: 'fetchVaultBox',
  kind: 'read',
  events: {
    success: EVENTS.vaultBox,
    failure: EVENTS.vaultBoxFailed,
    skip: { event: EVENTS.vaultBoxMissing, reason: false },
  },
  errors: {
    lookup: [CODES.vaultBoxMissing],
    state: [CODES.invalidBox],
  },
  contract: [],
} as const satisfies OperationEvent

/** Operation fetchVaultConfig. */
export const FETCH_VAULT_CONFIG = {
  name: 'fetchVaultConfig',
  kind: 'read',
  events: {
    success: EVENTS.vaultConfig,
    failure: EVENTS.vaultConfigFailed,
  },
  errors: {
    state: [CODES.missingRegistry, CODES.missingRefundWindow, CODES.missingSweepTarget],
  },
  contract: [],
} as const satisfies OperationEvent

/** Operation fetchRegisteredCampaignIds. */
export const FETCH_REGISTERED_CAMPAIGN_IDS = {
  name: 'fetchRegisteredCampaignIds',
  kind: 'read',
  events: {
    success: EVENTS.registryScan,
    failure: EVENTS.registryScanFailed,
  },
  errors: {},
  contract: [],
} as const satisfies OperationEvent

/** Operation fetchCampaignIds. */
export const FETCH_CAMPAIGN_IDS = {
  name: 'fetchCampaignIds',
  kind: 'read',
  events: {
    success: EVENTS.campaignsEnumerate,
    failure: EVENTS.campaignsEnumerateFailed,
  },
  errors: {},
  contract: [],
} as const satisfies OperationEvent

/** Operation isRegistered. */
export const IS_REGISTERED = {
  name: 'isRegistered',
  kind: 'read',
  events: {
    success: EVENTS.registryIsRegistered,
    failure: EVENTS.registryIsRegisteredFailed,
    skip: { event: EVENTS.registryIsRegisteredSkipped, reason: true },
  },
  errors: {},
  contract: [],
} as const satisfies OperationEvent

/** Every public operation and the events it logs. */
export const OPERATIONS = {
  createCampaign: CREATE_CAMPAIGN,
  registerCampaign: REGISTER_CAMPAIGN,
  verifyDeployment: VERIFY_DEPLOYMENT,
  pledge: PLEDGE,
  cancelPledge: CANCEL_PLEDGE,
  refund: REFUND,
  claim: CLAIM,
  deleteCampaign: DELETE_CAMPAIGN,
  settleOpen: SETTLE_OPEN,
  releaseClaimed: RELEASE_CLAIMED,
  finalize: FINALIZE,
  fetchChainTimestamp: FETCH_CHAIN_TIMESTAMP,
  fetchCampaignHeader: FETCH_CAMPAIGN_HEADER,
  fetchCampaign: FETCH_CAMPAIGN,
  listCampaigns: LIST_CAMPAIGNS,
  fetchMyLeaves: FETCH_MY_LEAVES,
  fetchMyPledgeTotal: FETCH_MY_PLEDGE_TOTAL,
  loadTree: LOAD_TREE,
  fetchPledges: FETCH_PLEDGES,
  fetchSpends: FETCH_SPENDS,
  fetchVaultBox: FETCH_VAULT_BOX,
  fetchVaultConfig: FETCH_VAULT_CONFIG,
  fetchRegisteredCampaignIds: FETCH_REGISTERED_CAMPAIGN_IDS,
  fetchCampaignIds: FETCH_CAMPAIGN_IDS,
  isRegistered: IS_REGISTERED,
} as const

/** Every public SDK operation. */
export type SdkOperation = keyof typeof OPERATIONS

type DeclaredValidationCode<O extends SdkOperation> = (typeof OPERATIONS)[O] extends {
  errors: { validation: readonly (infer C)[] }
}
  ? Extract<C, ValidationErrorCode>
  : never

type UniversalValidationCode = typeof UNIVERSAL_OPERATION_ERRORS extends { validation: readonly (infer C)[] } ? C : never

/** Validation codes an operation declares, including the universal one. */
export type OperationValidationCode<O extends SdkOperation> = O extends SdkOperation
  ? UniversalValidationCode | DeclaredValidationCode<O>
  : never

/** SDK write operation that sends a transaction. */
export type SdkWriteOperation = {
  [N in SdkOperation]: (typeof OPERATIONS)[N]['kind'] extends 'write' ? N : never
}[SdkOperation]

/** SDK read operation that returns chain or campaign data. */
export type SdkReadOperation = {
  [N in SdkOperation]: (typeof OPERATIONS)[N]['kind'] extends 'read' ? N : never
}[SdkOperation]

/** SDK deployment check that reads the Registry program hash without sending a transaction. */
export type SdkDeploymentOperation = {
  [N in SdkOperation]: (typeof OPERATIONS)[N]['kind'] extends 'deployment' ? N : never
}[SdkOperation]

/** One operation definition. */
export type SdkOperationEntry = (typeof OPERATIONS)[SdkOperation]

/** A write operation definition. */
export type SdkWriteEntry = Extract<SdkOperationEntry, { kind: 'write' }>

/** A read operation definition. */
export type SdkReadEntry = Extract<SdkOperationEntry, { kind: 'read' }>

/** A deployment operation definition. */
export type SdkDeploymentEntry = Extract<SdkOperationEntry, { kind: 'deployment' }>

/** A write that logs a request event. */
export type SdkRequestEntry = Extract<SdkWriteEntry, { events: { request: FixedEventSpec } }>

/** A write that logs a skip event. */
export type SdkSkipEntry = Extract<SdkWriteEntry, { events: { skip: { event: FixedEventSpec; reason: boolean } } }>

/** A write that logs a proof-retry event. */
export type SdkRetryEntry = Extract<SdkWriteEntry, { events: { retry: FixedEventSpec } }>

/** Every operation classified as a public operation role. */
export const OPERATION_ROLES = {
  createCampaign: 'operation',
  registerCampaign: 'operation',
  verifyDeployment: 'operation',
  pledge: 'operation',
  cancelPledge: 'operation',
  refund: 'operation',
  claim: 'operation',
  deleteCampaign: 'operation',
  settleOpen: 'operation',
  releaseClaimed: 'operation',
  finalize: 'operation',
  fetchChainTimestamp: 'operation',
  fetchCampaignHeader: 'operation',
  fetchCampaign: 'operation',
  listCampaigns: 'operation',
  fetchMyLeaves: 'operation',
  fetchMyPledgeTotal: 'operation',
  loadTree: 'operation',
  fetchPledges: 'operation',
  fetchSpends: 'operation',
  fetchVaultBox: 'operation',
  fetchVaultConfig: 'operation',
  fetchRegisteredCampaignIds: 'operation',
  fetchCampaignIds: 'operation',
  isRegistered: 'operation',
} as const

/**
 * Every code an operation can produce, including the universal families.
 *
 * @param operation The public operation.
 * @returns The sorted codes.
 */
export function operationErrorCodes(operation: SdkOperation): readonly SdkErrorCode[] {
  const { errors }: { errors: OperationErrors } = OPERATIONS[operation]
  const { kind } = OPERATIONS[operation]
  const codes: SdkErrorCode[] = [...UNIVERSAL_OPERATION_ERROR_CODES]
  if (kind === 'write') codes.push(...WRITE_OPERATION_ERROR_CODES)
  for (const family of OPERATION_ERROR_FAMILIES) {
    for (const code of errors[family] ?? []) codes.push(code)
  }
  return [...new Set(codes)].sort((left, right) => left.localeCompare(right))
}
