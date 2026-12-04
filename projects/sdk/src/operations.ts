/**
 * The public operation table: every chain-facing task the SDK exposes, the function that implements it, and the events it logs.
 *
 * Operation keys are public: they appear on `SdkError.operation` and in event names, so they stay stable when a function is renamed. `fn` is the checked link to the actual export.
 */

/** Which logging surface an operation belongs to. */
export type OperationKind = 'read' | 'write' | 'deployment'

/** The events one public operation can log. */
export interface OperationEvent {
  /** Which logging surface the operation belongs to. */
  kind: OperationKind
  /** Exported function that implements the operation. */
  fn: string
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
    fn: 'createCampaign',
    request: 'campaign.create.requested',
    success: 'campaign.create.created',
    failure: 'campaign.create.failed',
  },
  registerCampaign: {
    kind: 'write',
    fn: 'registerCampaign',
    request: 'campaign.register.requested',
    success: 'campaign.register.registered',
    failure: 'campaign.register.failed',
    skip: { event: 'campaign.register.skipped', reason: true },
  },
  verifyDeployment: {
    kind: 'deployment',
    fn: 'verifyDeployment',
    success: 'deployment.verified',
    failure: 'deployment.failed',
    skip: { event: 'deployment.skipped', reason: true },
  },
  pledge: {
    kind: 'write',
    fn: 'pledge',
    request: 'pledge.requested',
    success: 'pledge.confirmed',
    failure: 'pledge.failed',
    retry: 'pledge.proof-retry',
  },
  cancelPledge: {
    kind: 'write',
    fn: 'cancelPledge',
    request: 'pledge.cancel.requested',
    success: 'pledge.cancel.confirmed',
    failure: 'pledge.cancel.failed',
    retry: 'pledge.cancel.proof-retry',
  },
  refund: {
    kind: 'write',
    fn: 'refund',
    request: 'refund.requested',
    success: 'refund.confirmed',
    failure: 'refund.failed',
    retry: 'refund.proof-retry',
  },
  claim: {
    kind: 'write',
    fn: 'claim',
    request: 'claim.requested',
    success: 'claim.confirmed',
    failure: 'claim.failed',
  },
  deleteCampaign: {
    kind: 'write',
    fn: 'deleteCampaign',
    request: 'campaign.delete.requested',
    success: 'campaign.delete.confirmed',
    failure: 'campaign.delete.failed',
  },
  settleOpen: {
    kind: 'write',
    fn: 'settleOpen',
    request: 'vault.settle-open.requested',
    success: 'vault.settle-open.confirmed',
    failure: 'vault.settle-open.failed',
  },
  releaseClaimed: {
    kind: 'write',
    fn: 'releaseClaimed',
    request: 'vault.release-claimed.requested',
    success: 'vault.release-claimed.confirmed',
    failure: 'vault.release-claimed.failed',
  },
  finalize: {
    kind: 'write',
    fn: 'finalize',
    request: 'vault.finalize.requested',
    success: 'vault.finalize.confirmed',
    failure: 'vault.finalize.failed',
  },
  fetchChainTimestamp: { kind: 'read', fn: 'fetchChainTimestamp', success: 'chain.timestamp', failure: 'chain.timestamp.failed' },
  fetchCampaignHeader: {
    kind: 'read',
    fn: 'fetchCampaignHeader',
    success: 'campaign.header',
    failure: 'campaign.header.failed',
    skip: { event: 'campaign.header.skipped', reason: true },
  },
  getCampaign: {
    kind: 'read',
    fn: 'fetchCampaign',
    success: 'campaign.read',
    failure: 'campaign.read.failed',
    skip: { event: 'campaign.read.skipped', reason: true },
  },
  listCampaigns: { kind: 'read', fn: 'listCampaigns', success: 'campaigns.list', failure: 'campaigns.list.failed' },
  fetchMyLeaves: { kind: 'read', fn: 'fetchMyLeaves', success: 'leaves.read', failure: 'leaves.read.failed' },
  fetchMyPledge: { kind: 'read', fn: 'fetchMyPledgeTotal', success: 'pledge.read', failure: 'pledge.read.failed' },
  loadTree: { kind: 'read', fn: 'loadTree', success: 'tree.load', failure: 'tree.load.failed' },
  fetchPledges: { kind: 'read', fn: 'fetchPledges', success: 'pledges.read', failure: 'pledges.read.failed' },
  fetchSpends: { kind: 'read', fn: 'fetchSpends', success: 'spends.read', failure: 'spends.read.failed' },
  fetchVaultBox: {
    kind: 'read',
    fn: 'fetchVaultBox',
    success: 'vault.box',
    failure: 'vault.box.failed',
    skip: { event: 'vault.box.missing', reason: false },
  },
  fetchVaultConfig: { kind: 'read', fn: 'fetchVaultConfig', success: 'vault.config', failure: 'vault.config.failed' },
  fetchRegisteredCampaignIds: {
    kind: 'read',
    fn: 'fetchRegisteredCampaignIds',
    success: 'registry.scan',
    failure: 'registry.scan.failed',
  },
  enumerateCampaigns: { kind: 'read', fn: 'fetchCampaignIds', success: 'campaigns.enumerate', failure: 'campaigns.enumerate.failed' },
  isRegistered: {
    kind: 'read',
    fn: 'isRegistered',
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
