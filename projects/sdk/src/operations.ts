import type { FailureEventSpec, FixedEventSpec } from './events.js'
import { EVENTS } from './events.js'

/** Which logging surface an operation belongs to. */
export type OperationKind = 'read' | 'write' | 'deployment'

/** The events one public operation can log; the operation key is the exported function name. */
export interface OperationEvents {
  /** Event logged before a send. */
  request?: FixedEventSpec
  /** Event logged when the operation succeeds. */
  success: FixedEventSpec
  /** Event logged when the operation fails. */
  failure: FailureEventSpec
  /** Event logged when the operation performs no work; `reason` says whether its context carries the reason. */
  skip?: FixedEventSpec & { reason: boolean }
  /** Event logged when a proof-carrying write rebuilds its proof after a concurrent write. */
  retry?: FixedEventSpec
}

/** One public operation and the events it logs. */
export interface OperationEvent {
  readonly name: string
  readonly kind: OperationKind
  readonly events: OperationEvents
}

/** Operation createCampaign. */
export const CREATE_CAMPAIGN = {
  name: 'createCampaign',
  kind: 'write',
  events: {
    request: EVENTS.campaignCreateRequested,
    success: EVENTS.campaignCreateCreated,
    failure: EVENTS.campaignCreateFailed,
  },
} as const satisfies OperationEvent

/** Operation registerCampaign. */
export const REGISTER_CAMPAIGN = {
  name: 'registerCampaign',
  kind: 'write',
  events: {
    request: EVENTS.campaignRegisterRequested,
    success: EVENTS.campaignRegisterRegistered,
    failure: EVENTS.campaignRegisterFailed,
    skip: { ...EVENTS.campaignRegisterSkipped, reason: true },
  },
} as const satisfies OperationEvent

/** Operation verifyDeployment. */
export const VERIFY_DEPLOYMENT = {
  name: 'verifyDeployment',
  kind: 'deployment',
  events: {
    success: EVENTS.deploymentVerified,
    failure: EVENTS.deploymentFailed,
    skip: { ...EVENTS.deploymentSkipped, reason: true },
  },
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
} as const satisfies OperationEvent

/** Operation abortCampaign. */
export const ABORT_CAMPAIGN = {
  name: 'abortCampaign',
  kind: 'write',
  events: {
    request: EVENTS.campaignAbortRequested,
    success: EVENTS.campaignAbortConfirmed,
    failure: EVENTS.campaignAbortFailed,
  },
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
} as const satisfies OperationEvent

/** Operation fetchChainTimestamp. */
export const FETCH_CHAIN_TIMESTAMP = {
  name: 'fetchChainTimestamp',
  kind: 'read',
  events: {
    success: EVENTS.chainTimestamp,
    failure: EVENTS.chainTimestampFailed,
  },
} as const satisfies OperationEvent

/** Operation fetchCampaignHeader. */
export const FETCH_CAMPAIGN_HEADER = {
  name: 'fetchCampaignHeader',
  kind: 'read',
  events: {
    success: EVENTS.campaignHeader,
    failure: EVENTS.campaignHeaderFailed,
    skip: { ...EVENTS.campaignHeaderSkipped, reason: true },
  },
} as const satisfies OperationEvent

/** Operation fetchCampaign. */
export const FETCH_CAMPAIGN = {
  name: 'fetchCampaign',
  kind: 'read',
  events: {
    success: EVENTS.campaignRead,
    failure: EVENTS.campaignReadFailed,
    skip: { ...EVENTS.campaignReadSkipped, reason: true },
  },
} as const satisfies OperationEvent

/** Operation listCampaigns. */
export const LIST_CAMPAIGNS = {
  name: 'listCampaigns',
  kind: 'read',
  events: {
    success: EVENTS.campaignsList,
    failure: EVENTS.campaignsListFailed,
  },
} as const satisfies OperationEvent

/** Operation fetchMyLeaves. */
export const FETCH_MY_LEAVES = {
  name: 'fetchMyLeaves',
  kind: 'read',
  events: {
    success: EVENTS.leavesRead,
    failure: EVENTS.leavesReadFailed,
  },
} as const satisfies OperationEvent

/** Operation fetchMyPledgeTotal. */
export const FETCH_MY_PLEDGE_TOTAL = {
  name: 'fetchMyPledgeTotal',
  kind: 'read',
  events: {
    success: EVENTS.pledgeRead,
    failure: EVENTS.pledgeReadFailed,
  },
} as const satisfies OperationEvent

/** Operation fetchMyPledges. */
export const FETCH_MY_PLEDGES = {
  name: 'fetchMyPledges',
  kind: 'read',
  events: {
    success: EVENTS.myPledgesRead,
    failure: EVENTS.myPledgesReadFailed,
  },
} as const satisfies OperationEvent

/** Operation loadTree. */
export const LOAD_TREE = {
  name: 'loadTree',
  kind: 'read',
  events: {
    success: EVENTS.treeLoad,
    failure: EVENTS.treeLoadFailed,
  },
} as const satisfies OperationEvent

/** Operation fetchPledges. */
export const FETCH_PLEDGES = {
  name: 'fetchPledges',
  kind: 'read',
  events: {
    success: EVENTS.pledgesRead,
    failure: EVENTS.pledgesReadFailed,
  },
} as const satisfies OperationEvent

/** Operation fetchSpends. */
export const FETCH_SPENDS = {
  name: 'fetchSpends',
  kind: 'read',
  events: {
    success: EVENTS.spendsRead,
    failure: EVENTS.spendsReadFailed,
  },
} as const satisfies OperationEvent

/** Operation fetchVaultBox. */
export const FETCH_VAULT_BOX = {
  name: 'fetchVaultBox',
  kind: 'read',
  events: {
    success: EVENTS.vaultBox,
    failure: EVENTS.vaultBoxFailed,
    skip: { ...EVENTS.vaultBoxMissing, reason: false },
  },
} as const satisfies OperationEvent

/** Operation fetchVaultConfig. */
export const FETCH_VAULT_CONFIG = {
  name: 'fetchVaultConfig',
  kind: 'read',
  events: {
    success: EVENTS.vaultConfig,
    failure: EVENTS.vaultConfigFailed,
  },
} as const satisfies OperationEvent

/** Operation fetchRegisteredCampaignIds. */
export const FETCH_REGISTERED_CAMPAIGN_IDS = {
  name: 'fetchRegisteredCampaignIds',
  kind: 'read',
  events: {
    success: EVENTS.registryScan,
    failure: EVENTS.registryScanFailed,
  },
} as const satisfies OperationEvent

/** Operation fetchCampaignIds. */
export const FETCH_CAMPAIGN_IDS = {
  name: 'fetchCampaignIds',
  kind: 'read',
  events: {
    success: EVENTS.campaignsEnumerate,
    failure: EVENTS.campaignsEnumerateFailed,
  },
} as const satisfies OperationEvent

/** Operation isRegistered. */
export const IS_REGISTERED = {
  name: 'isRegistered',
  kind: 'read',
  events: {
    success: EVENTS.registryIsRegistered,
    failure: EVENTS.registryIsRegisteredFailed,
    skip: { ...EVENTS.registryIsRegisteredSkipped, reason: true },
  },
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
  abortCampaign: ABORT_CAMPAIGN,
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
  fetchMyPledges: FETCH_MY_PLEDGES,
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
export type SdkSkipEntry = Extract<SdkWriteEntry, { events: { skip: FixedEventSpec & { reason: boolean } } }>

/** A write that logs a proof-retry event. */
export type SdkRetryEntry = Extract<SdkWriteEntry, { events: { retry: FixedEventSpec } }>
