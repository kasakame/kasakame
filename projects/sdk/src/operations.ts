/** Public operation table; the key is the exported function name and SdkError.operation uses it. */

/** Which logging surface an operation belongs to. */
export type OperationKind = 'read' | 'write' | 'deployment'

/** The events one public operation can log; the operation key is the exported function name. */
export interface OperationEvent {
  /** Which logging surface the operation belongs to. */
  kind: OperationKind
  /** Event logged before a send. */
  request?: string
  /** Event logged when the operation succeeds. */
  success?: string
  /** Event logged when the operation fails. */
  failure: string
  /** Event logged when the operation performs no work; `reason` says whether its context carries the reason. */
  skip?: { event: string; reason: boolean }
  /** Event logged when a proof-carrying write rebuilds its proof after a concurrent write. */
  retry?: string
}

/** Every public operation and the events it logs. */
export const OPERATIONS = {
  createCampaign: {
    kind: 'write',
    request: 'campaign.create.requested',
    success: 'campaign.create.created',
    failure: 'campaign.create.failed',
  },
  registerCampaign: {
    kind: 'write',
    request: 'campaign.register.requested',
    success: 'campaign.register.registered',
    failure: 'campaign.register.failed',
    skip: { event: 'campaign.register.skipped', reason: true },
  },
  verifyDeployment: {
    kind: 'deployment',
    success: 'deployment.verified',
    failure: 'deployment.failed',
    skip: { event: 'deployment.skipped', reason: true },
  },
  pledge: {
    kind: 'write',
    request: 'pledge.requested',
    success: 'pledge.confirmed',
    failure: 'pledge.failed',
    retry: 'pledge.proof-retry',
  },
  cancelPledge: {
    kind: 'write',
    request: 'pledge.cancel.requested',
    success: 'pledge.cancel.confirmed',
    failure: 'pledge.cancel.failed',
    retry: 'pledge.cancel.proof-retry',
  },
  refund: {
    kind: 'write',
    request: 'refund.requested',
    success: 'refund.confirmed',
    failure: 'refund.failed',
    retry: 'refund.proof-retry',
  },
  claim: {
    kind: 'write',
    request: 'claim.requested',
    success: 'claim.confirmed',
    failure: 'claim.failed',
  },
  deleteCampaign: {
    kind: 'write',
    request: 'campaign.delete.requested',
    success: 'campaign.delete.confirmed',
    failure: 'campaign.delete.failed',
  },
  settleOpen: {
    kind: 'write',
    request: 'vault.settle-open.requested',
    success: 'vault.settle-open.confirmed',
    failure: 'vault.settle-open.failed',
  },
  releaseClaimed: {
    kind: 'write',
    request: 'vault.release-claimed.requested',
    success: 'vault.release-claimed.confirmed',
    failure: 'vault.release-claimed.failed',
  },
  finalize: {
    kind: 'write',
    request: 'vault.finalize.requested',
    success: 'vault.finalize.confirmed',
    failure: 'vault.finalize.failed',
  },
  fetchChainTimestamp: { kind: 'read', success: 'chain.timestamp', failure: 'chain.timestamp.failed' },
  fetchCampaignHeader: {
    kind: 'read',
    success: 'campaign.header',
    failure: 'campaign.header.failed',
    skip: { event: 'campaign.header.skipped', reason: true },
  },
  fetchCampaign: {
    kind: 'read',
    success: 'campaign.read',
    failure: 'campaign.read.failed',
    skip: { event: 'campaign.read.skipped', reason: true },
  },
  listCampaigns: { kind: 'read', success: 'campaigns.list', failure: 'campaigns.list.failed' },
  fetchMyLeaves: { kind: 'read', success: 'leaves.read', failure: 'leaves.read.failed' },
  fetchMyPledgeTotal: { kind: 'read', success: 'pledge.read', failure: 'pledge.read.failed' },
  loadTree: { kind: 'read', success: 'tree.load', failure: 'tree.load.failed' },
  fetchPledges: { kind: 'read', success: 'pledges.read', failure: 'pledges.read.failed' },
  fetchSpends: { kind: 'read', success: 'spends.read', failure: 'spends.read.failed' },
  fetchVaultBox: {
    kind: 'read',
    success: 'vault.box',
    failure: 'vault.box.failed',
    skip: { event: 'vault.box.missing', reason: false },
  },
  fetchVaultConfig: { kind: 'read', success: 'vault.config', failure: 'vault.config.failed' },
  fetchRegisteredCampaignIds: {
    kind: 'read',
    success: 'registry.scan',
    failure: 'registry.scan.failed',
  },
  fetchCampaignIds: { kind: 'read', success: 'campaigns.enumerate', failure: 'campaigns.enumerate.failed' },
  isRegistered: {
    kind: 'read',
    success: 'registry.is-registered',
    failure: 'registry.is-registered.failed',
    skip: { event: 'registry.is-registered.skipped', reason: true },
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
