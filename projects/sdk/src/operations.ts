import type {
  ContractErrorCode,
  ContractMethodRef,
  LookupErrorCode,
  NetworkErrorCode,
  RegistryErrorCode,
  SdkErrorCode,
  SessionErrorCode,
  StateErrorCode,
  ValidationErrorCode,
  WalletErrorCode,
} from './errors.js'
import { CODES, contractErrorsForMethods, NETWORK_ERROR_CODES, SESSION_ERROR_CODES, WALLET_ERROR_CODES } from './errors.js'
import type { FailureEventSpec, FixedEventSpec } from './events.js'
import { EVENTS } from './events.js'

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

/** Codes every operation can produce, declared once. */
export const UNIVERSAL_OPERATION_ERRORS = {
  validation: [CODES.sdkNotConfigured],
  network: NETWORK_ERROR_CODES,
} as const satisfies OperationErrors

/** Codes every write operation can produce, declared once. */
export const WRITE_OPERATION_ERRORS = {
  wallet: WALLET_ERROR_CODES,
  session: SESSION_ERROR_CODES,
} as const satisfies OperationErrors

/** Flat universal codes, in family order. */
export const UNIVERSAL_OPERATION_ERROR_CODES: readonly SdkErrorCode[] = [
  ...UNIVERSAL_OPERATION_ERRORS.validation,
  ...UNIVERSAL_OPERATION_ERRORS.network,
]

/** Flat write-only codes, in family order. */
export const WRITE_OPERATION_ERROR_CODES: readonly SdkErrorCode[] = [...WRITE_OPERATION_ERRORS.wallet, ...WRITE_OPERATION_ERRORS.session]

/** The events one public operation can log; the operation key is the exported function name. */
export interface OperationEvent {
  /** Which logging surface the operation belongs to. */
  kind: OperationKind
  /** Operation-specific failures; universal families are declared once below. */
  errors: OperationErrors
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

/** Contract methods each operation can call, in group order; the contract error set derives from these. */
export const CONTRACT_METHODS_BY_OPERATION = {
  createCampaign: [
    ['Campaign', 'create'],
    ['Registry', 'register'],
  ],
  registerCampaign: [['Registry', 'register']],
  verifyDeployment: [],
  pledge: [
    ['Campaign', 'pledge'],
    ['ClaimsVault', 'credit'],
  ],
  cancelPledge: [['Campaign', 'cancelPledge']],
  refund: [
    ['Campaign', 'refund'],
    ['ClaimsVault', 'refund'],
  ],
  claim: [['Campaign', 'claim']],
  deleteCampaign: [
    ['Registry', 'unregister'],
    ['Campaign', 'delete'],
  ],
  settleOpen: [['ClaimsVault', 'settleOpen']],
  releaseClaimed: [['ClaimsVault', 'releaseClaimed']],
  finalize: [['ClaimsVault', 'finalize']],
  fetchChainTimestamp: [],
  fetchCampaignHeader: [],
  fetchCampaign: [],
  listCampaigns: [],
  fetchMyLeaves: [],
  fetchMyPledgeTotal: [],
  loadTree: [],
  fetchPledges: [],
  fetchSpends: [],
  fetchVaultBox: [],
  fetchVaultConfig: [],
  fetchRegisteredCampaignIds: [],
  fetchCampaignIds: [],
  isRegistered: [],
} as const satisfies Record<string, readonly ContractMethodRef[]>

/** Error families a deployment check can produce; create composes them because it verifies first. */
const VERIFY_DEPLOYMENT_ERRORS = {
  validation: [CODES.missingBytecode],
  registry: [CODES.hashMismatch],
} as const satisfies OperationErrors

type OperationTable = Record<string, OperationEvent>
type NamedOperationTable<T extends OperationTable> = { [K in keyof T]: T[K] & { readonly name: K } }

/**
 * Add the operation key to each entry, so call sites pass the entry instead of its name.
 *
 * @param table The operation definitions.
 * @returns The same entries with their key as `name`.
 */
function defineOperations<T extends OperationTable>(table: T): NamedOperationTable<T> {
  const named: Record<string, OperationEvent & { name: string }> = {}
  for (const [name, operation] of Object.entries(table)) named[name] = { ...operation, name }
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the loop adds each key as the entry name.
  return named as NamedOperationTable<T>
}

/** Every public operation and the events it logs. */
export const OPERATIONS = defineOperations({
  createCampaign: {
    kind: 'write',
    errors: {
      validation: VERIFY_DEPLOYMENT_ERRORS.validation,
      registry: VERIFY_DEPLOYMENT_ERRORS.registry,
      contract: contractErrorsForMethods(CONTRACT_METHODS_BY_OPERATION.createCampaign),
    },
    request: EVENTS.campaignCreateRequested,
    success: EVENTS.campaignCreateCreated,
    failure: EVENTS.campaignCreateFailed,
  },
  registerCampaign: {
    kind: 'write',
    errors: { contract: contractErrorsForMethods(CONTRACT_METHODS_BY_OPERATION.registerCampaign) },
    request: EVENTS.campaignRegisterRequested,
    success: EVENTS.campaignRegisterRegistered,
    failure: EVENTS.campaignRegisterFailed,
    skip: { event: EVENTS.campaignRegisterSkipped, reason: true },
  },
  verifyDeployment: {
    kind: 'deployment',
    errors: VERIFY_DEPLOYMENT_ERRORS,
    success: EVENTS.deploymentVerified,
    failure: EVENTS.deploymentFailed,
    skip: { event: EVENTS.deploymentSkipped, reason: true },
  },
  pledge: {
    kind: 'write',
    errors: { contract: contractErrorsForMethods(CONTRACT_METHODS_BY_OPERATION.pledge) },
    request: EVENTS.pledgeRequested,
    success: EVENTS.pledgeConfirmed,
    failure: EVENTS.pledgeFailed,
    retry: EVENTS.pledgeProofRetry,
  },
  cancelPledge: {
    kind: 'write',
    errors: { contract: contractErrorsForMethods(CONTRACT_METHODS_BY_OPERATION.cancelPledge) },
    request: EVENTS.pledgeCancelRequested,
    success: EVENTS.pledgeCancelConfirmed,
    failure: EVENTS.pledgeCancelFailed,
    retry: EVENTS.pledgeCancelProofRetry,
  },
  refund: {
    kind: 'write',
    errors: {
      contract: contractErrorsForMethods(CONTRACT_METHODS_BY_OPERATION.refund),
      state: [CODES.invalidBox],
    },
    request: EVENTS.refundRequested,
    success: EVENTS.refundConfirmed,
    failure: EVENTS.refundFailed,
    retry: EVENTS.refundProofRetry,
  },
  claim: {
    kind: 'write',
    errors: { contract: contractErrorsForMethods(CONTRACT_METHODS_BY_OPERATION.claim) },
    request: EVENTS.claimRequested,
    success: EVENTS.claimConfirmed,
    failure: EVENTS.claimFailed,
  },
  deleteCampaign: {
    kind: 'write',
    errors: {
      contract: contractErrorsForMethods(CONTRACT_METHODS_BY_OPERATION.deleteCampaign),
      state: [CODES.missingRegistry, CODES.missingRefundWindow, CODES.missingSweepTarget],
    },
    request: EVENTS.campaignDeleteRequested,
    success: EVENTS.campaignDeleteConfirmed,
    failure: EVENTS.campaignDeleteFailed,
  },
  settleOpen: {
    kind: 'write',
    errors: { contract: contractErrorsForMethods(CONTRACT_METHODS_BY_OPERATION.settleOpen) },
    request: EVENTS.vaultSettleOpenRequested,
    success: EVENTS.vaultSettleOpenConfirmed,
    failure: EVENTS.vaultSettleOpenFailed,
  },
  releaseClaimed: {
    kind: 'write',
    errors: { contract: contractErrorsForMethods(CONTRACT_METHODS_BY_OPERATION.releaseClaimed) },
    request: EVENTS.vaultReleaseClaimedRequested,
    success: EVENTS.vaultReleaseClaimedConfirmed,
    failure: EVENTS.vaultReleaseClaimedFailed,
  },
  finalize: {
    kind: 'write',
    errors: {
      contract: contractErrorsForMethods(CONTRACT_METHODS_BY_OPERATION.finalize),
      state: [CODES.invalidBox],
    },
    request: EVENTS.vaultFinalizeRequested,
    success: EVENTS.vaultFinalizeConfirmed,
    failure: EVENTS.vaultFinalizeFailed,
  },
  fetchChainTimestamp: { kind: 'read', errors: {}, success: EVENTS.chainTimestamp, failure: EVENTS.chainTimestampFailed },
  fetchCampaignHeader: {
    kind: 'read',
    errors: {
      lookup: [CODES.campaignNotFound, CODES.campaignNotIndexed],
      state: [CODES.invalidBox],
    },
    success: EVENTS.campaignHeader,
    failure: EVENTS.campaignHeaderFailed,
    skip: { event: EVENTS.campaignHeaderSkipped, reason: true },
  },
  fetchCampaign: {
    kind: 'read',
    errors: {
      lookup: [CODES.campaignNotFound, CODES.campaignNotIndexed, CODES.notACampaign],
      state: [CODES.invalidBox],
    },
    success: EVENTS.campaignRead,
    failure: EVENTS.campaignReadFailed,
    skip: { event: EVENTS.campaignReadSkipped, reason: true },
  },
  listCampaigns: {
    kind: 'read',
    errors: { state: [CODES.invalidBox] },
    success: EVENTS.campaignsList,
    failure: EVENTS.campaignsListFailed,
  },
  fetchMyLeaves: { kind: 'read', errors: {}, success: EVENTS.leavesRead, failure: EVENTS.leavesReadFailed },
  fetchMyPledgeTotal: { kind: 'read', errors: {}, success: EVENTS.pledgeRead, failure: EVENTS.pledgeReadFailed },
  loadTree: { kind: 'read', errors: {}, success: EVENTS.treeLoad, failure: EVENTS.treeLoadFailed },
  fetchPledges: { kind: 'read', errors: {}, success: EVENTS.pledgesRead, failure: EVENTS.pledgesReadFailed },
  fetchSpends: { kind: 'read', errors: {}, success: EVENTS.spendsRead, failure: EVENTS.spendsReadFailed },
  fetchVaultBox: {
    kind: 'read',
    errors: { lookup: [CODES.vaultBoxMissing], state: [CODES.invalidBox] },
    success: EVENTS.vaultBox,
    failure: EVENTS.vaultBoxFailed,
    skip: { event: EVENTS.vaultBoxMissing, reason: false },
  },
  fetchVaultConfig: {
    kind: 'read',
    errors: { state: [CODES.missingRegistry, CODES.missingRefundWindow, CODES.missingSweepTarget] },
    success: EVENTS.vaultConfig,
    failure: EVENTS.vaultConfigFailed,
  },
  fetchRegisteredCampaignIds: {
    kind: 'read',
    errors: {},
    success: EVENTS.registryScan,
    failure: EVENTS.registryScanFailed,
  },
  fetchCampaignIds: { kind: 'read', errors: {}, success: EVENTS.campaignsEnumerate, failure: EVENTS.campaignsEnumerateFailed },
  isRegistered: {
    kind: 'read',
    errors: {},
    success: EVENTS.registryIsRegistered,
    failure: EVENTS.registryIsRegisteredFailed,
    skip: { event: EVENTS.registryIsRegisteredSkipped, reason: true },
  },
} as const)

/** Every public SDK operation. */
export type SdkOperation = keyof typeof OPERATIONS

type DeclaredValidationCode<O extends SdkOperation> = (typeof OPERATIONS)[O] extends {
  errors: { validation: readonly (infer C)[] }
}
  ? Extract<C, ValidationErrorCode>
  : never

/** Validation codes an operation declares, including the universal one. */
export type OperationValidationCode<O extends SdkOperation> = O extends SdkOperation
  ? typeof CODES.sdkNotConfigured | DeclaredValidationCode<O>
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
export type SdkRequestEntry = Extract<SdkWriteEntry, { request: FixedEventSpec }>

/** A write that logs a skip event. */
export type SdkSkipEntry = Extract<SdkWriteEntry, { skip: { event: FixedEventSpec; reason: boolean } }>

/** A write that logs a proof-retry event. */
export type SdkRetryEntry = Extract<SdkWriteEntry, { retry: FixedEventSpec }>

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
