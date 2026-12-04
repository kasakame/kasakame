import type { ContractMethodRef } from './contract-errors.js'
import { contractErrorsForMethods } from './contract-errors.js'
import type {
  ContractErrorCode,
  LookupErrorCode,
  NetworkErrorCode,
  RegistryErrorCode,
  SessionErrorCode,
  StateErrorCode,
  ValidationErrorCode,
  WalletErrorCode,
} from './errors.js'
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

/** The events one public operation can log; the operation key is the exported function name. */
export interface OperationEvent {
  /** Which logging surface the operation belongs to. */
  kind: OperationKind
  /** Operation-specific failures; universal families are declared once in `errors.ts`. */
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

/** Every public operation and the events it logs. */
export const OPERATIONS = {
  createCampaign: {
    kind: 'write',
    errors: {
      validation: ['invalid-title', 'invalid-metadata', 'invalid-goal', 'invalid-deadline', 'missing-bytecode'],
      registry: ['hash-mismatch'],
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
    errors: { validation: ['missing-bytecode'], registry: ['hash-mismatch'] },
    success: EVENTS.deploymentVerified,
    failure: EVENTS.deploymentFailed,
    skip: { event: EVENTS.deploymentSkipped, reason: true },
  },
  pledge: {
    kind: 'write',
    errors: {
      validation: ['invalid-amount'],
      contract: contractErrorsForMethods(CONTRACT_METHODS_BY_OPERATION.pledge),
    },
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
      state: ['invalid-box'],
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
      state: ['missing-registry', 'missing-refund-window', 'missing-sweep-target'],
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
      state: ['invalid-box'],
    },
    request: EVENTS.vaultFinalizeRequested,
    success: EVENTS.vaultFinalizeConfirmed,
    failure: EVENTS.vaultFinalizeFailed,
  },
  fetchChainTimestamp: { kind: 'read', errors: {}, success: EVENTS.chainTimestamp, failure: EVENTS.chainTimestampFailed },
  fetchCampaignHeader: {
    kind: 'read',
    errors: {
      lookup: ['campaign-not-found', 'campaign-not-indexed'],
      state: ['invalid-box'],
    },
    success: EVENTS.campaignHeader,
    failure: EVENTS.campaignHeaderFailed,
    skip: { event: EVENTS.campaignHeaderSkipped, reason: true },
  },
  fetchCampaign: {
    kind: 'read',
    errors: {
      lookup: ['campaign-not-found', 'campaign-not-indexed', 'not-a-campaign'],
      state: ['invalid-box'],
    },
    success: EVENTS.campaignRead,
    failure: EVENTS.campaignReadFailed,
    skip: { event: EVENTS.campaignReadSkipped, reason: true },
  },
  listCampaigns: { kind: 'read', errors: { state: ['invalid-box'] }, success: EVENTS.campaignsList, failure: EVENTS.campaignsListFailed },
  fetchMyLeaves: { kind: 'read', errors: {}, success: EVENTS.leavesRead, failure: EVENTS.leavesReadFailed },
  fetchMyPledgeTotal: { kind: 'read', errors: {}, success: EVENTS.pledgeRead, failure: EVENTS.pledgeReadFailed },
  loadTree: { kind: 'read', errors: {}, success: EVENTS.treeLoad, failure: EVENTS.treeLoadFailed },
  fetchPledges: { kind: 'read', errors: {}, success: EVENTS.pledgesRead, failure: EVENTS.pledgesReadFailed },
  fetchSpends: { kind: 'read', errors: {}, success: EVENTS.spendsRead, failure: EVENTS.spendsReadFailed },
  fetchVaultBox: {
    kind: 'read',
    errors: { lookup: ['vault-box-missing'], state: ['invalid-box'] },
    success: EVENTS.vaultBox,
    failure: EVENTS.vaultBoxFailed,
    skip: { event: EVENTS.vaultBoxMissing, reason: false },
  },
  fetchVaultConfig: {
    kind: 'read',
    errors: { state: ['missing-registry', 'missing-refund-window', 'missing-sweep-target'] },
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
} as const satisfies Record<string, OperationEvent>

/** Every public SDK operation. */
export type SdkOperation = keyof typeof OPERATIONS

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
