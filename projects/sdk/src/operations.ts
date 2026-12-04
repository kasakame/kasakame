import type { FailureEventSpec, FixedEventSpec } from './events.js'
import { EVENTS } from './events.js'

/** Public operation table; the key is the exported function name and SdkError.operation uses it. */

/** Which logging surface an operation belongs to. */
export type OperationKind = 'read' | 'write' | 'deployment'

/** The events one public operation can log; the operation key is the exported function name. */
export interface OperationEvent {
  /** Which logging surface the operation belongs to. */
  kind: OperationKind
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

/** Every public operation and the events it logs. */
export const OPERATIONS = {
  createCampaign: {
    kind: 'write',
    request: EVENTS.campaignCreateRequested,
    success: EVENTS.campaignCreateCreated,
    failure: EVENTS.campaignCreateFailed,
  },
  registerCampaign: {
    kind: 'write',
    request: EVENTS.campaignRegisterRequested,
    success: EVENTS.campaignRegisterRegistered,
    failure: EVENTS.campaignRegisterFailed,
    skip: { event: EVENTS.campaignRegisterSkipped, reason: true },
  },
  verifyDeployment: {
    kind: 'deployment',
    success: EVENTS.deploymentVerified,
    failure: EVENTS.deploymentFailed,
    skip: { event: EVENTS.deploymentSkipped, reason: true },
  },
  pledge: {
    kind: 'write',
    request: EVENTS.pledgeRequested,
    success: EVENTS.pledgeConfirmed,
    failure: EVENTS.pledgeFailed,
    retry: EVENTS.pledgeProofRetry,
  },
  cancelPledge: {
    kind: 'write',
    request: EVENTS.pledgeCancelRequested,
    success: EVENTS.pledgeCancelConfirmed,
    failure: EVENTS.pledgeCancelFailed,
    retry: EVENTS.pledgeCancelProofRetry,
  },
  refund: {
    kind: 'write',
    request: EVENTS.refundRequested,
    success: EVENTS.refundConfirmed,
    failure: EVENTS.refundFailed,
    retry: EVENTS.refundProofRetry,
  },
  claim: {
    kind: 'write',
    request: EVENTS.claimRequested,
    success: EVENTS.claimConfirmed,
    failure: EVENTS.claimFailed,
  },
  deleteCampaign: {
    kind: 'write',
    request: EVENTS.campaignDeleteRequested,
    success: EVENTS.campaignDeleteConfirmed,
    failure: EVENTS.campaignDeleteFailed,
  },
  settleOpen: {
    kind: 'write',
    request: EVENTS.vaultSettleOpenRequested,
    success: EVENTS.vaultSettleOpenConfirmed,
    failure: EVENTS.vaultSettleOpenFailed,
  },
  releaseClaimed: {
    kind: 'write',
    request: EVENTS.vaultReleaseClaimedRequested,
    success: EVENTS.vaultReleaseClaimedConfirmed,
    failure: EVENTS.vaultReleaseClaimedFailed,
  },
  finalize: {
    kind: 'write',
    request: EVENTS.vaultFinalizeRequested,
    success: EVENTS.vaultFinalizeConfirmed,
    failure: EVENTS.vaultFinalizeFailed,
  },
  fetchChainTimestamp: { kind: 'read', success: EVENTS.chainTimestamp, failure: EVENTS.chainTimestampFailed },
  fetchCampaignHeader: {
    kind: 'read',
    success: EVENTS.campaignHeader,
    failure: EVENTS.campaignHeaderFailed,
    skip: { event: EVENTS.campaignHeaderSkipped, reason: true },
  },
  fetchCampaign: {
    kind: 'read',
    success: EVENTS.campaignRead,
    failure: EVENTS.campaignReadFailed,
    skip: { event: EVENTS.campaignReadSkipped, reason: true },
  },
  listCampaigns: { kind: 'read', success: EVENTS.campaignsList, failure: EVENTS.campaignsListFailed },
  fetchMyLeaves: { kind: 'read', success: EVENTS.leavesRead, failure: EVENTS.leavesReadFailed },
  fetchMyPledgeTotal: { kind: 'read', success: EVENTS.pledgeRead, failure: EVENTS.pledgeReadFailed },
  loadTree: { kind: 'read', success: EVENTS.treeLoad, failure: EVENTS.treeLoadFailed },
  fetchPledges: { kind: 'read', success: EVENTS.pledgesRead, failure: EVENTS.pledgesReadFailed },
  fetchSpends: { kind: 'read', success: EVENTS.spendsRead, failure: EVENTS.spendsReadFailed },
  fetchVaultBox: {
    kind: 'read',
    success: EVENTS.vaultBox,
    failure: EVENTS.vaultBoxFailed,
    skip: { event: EVENTS.vaultBoxMissing, reason: false },
  },
  fetchVaultConfig: { kind: 'read', success: EVENTS.vaultConfig, failure: EVENTS.vaultConfigFailed },
  fetchRegisteredCampaignIds: {
    kind: 'read',
    success: EVENTS.registryScan,
    failure: EVENTS.registryScanFailed,
  },
  fetchCampaignIds: { kind: 'read', success: EVENTS.campaignsEnumerate, failure: EVENTS.campaignsEnumerateFailed },
  isRegistered: {
    kind: 'read',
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
