import type { SdkOperation, SdkReadOperation } from '../runtime/sdk-error.js'

/** The send operations that emit a request event. */
export const WRITE_REQUESTED = {
  createCampaign: 'campaign.create.requested',
  registerCampaign: 'campaign.register.requested',
  pledge: 'pledge.requested',
  cancelPledge: 'pledge.cancel.requested',
  refund: 'refund.requested',
  claim: 'claim.requested',
  deleteCampaign: 'campaign.delete.requested',
  settleOpen: 'vault.settle-open.requested',
  releaseClaimed: 'vault.release-claimed.requested',
  finalize: 'vault.finalize.requested',
} as const

/** The success event for every write and the deployment check. */
export const WRITE_SUCCESS = {
  createCampaign: 'campaign.create.created',
  registerCampaign: 'campaign.register.registered',
  verifyDeployment: 'deployment.verified',
  pledge: 'pledge.confirmed',
  cancelPledge: 'pledge.cancel.confirmed',
  refund: 'refund.confirmed',
  claim: 'claim.confirmed',
  deleteCampaign: 'campaign.delete.confirmed',
  settleOpen: 'vault.settle-open.confirmed',
  releaseClaimed: 'vault.release-claimed.confirmed',
  finalize: 'vault.finalize.confirmed',
} as const

/** The failure event for every write and the deployment check. */
export const WRITE_FAILED = {
  createCampaign: 'campaign.create.failed',
  registerCampaign: 'campaign.register.failed',
  verifyDeployment: 'deployment.failed',
  pledge: 'pledge.failed',
  cancelPledge: 'pledge.cancel.failed',
  refund: 'refund.failed',
  claim: 'claim.failed',
  deleteCampaign: 'campaign.delete.failed',
  settleOpen: 'vault.settle-open.failed',
  releaseClaimed: 'vault.release-claimed.failed',
  finalize: 'vault.finalize.failed',
} as const

/** The skip event for writes that can intentionally send nothing. */
export const WRITE_SKIPPED = {
  registerCampaign: 'campaign.register.skipped',
  verifyDeployment: 'deployment.skipped',
} as const

/** The failure event for every public read. */
export const READ_FAILED = {
  fetchChainTimestamp: 'chain.timestamp.failed',
  fetchCampaignHeader: 'campaign.header.failed',
  getCampaign: 'campaign.read.failed',
  listCampaigns: 'campaigns.list.failed',
  fetchMyLeaves: 'leaves.read.failed',
  fetchMyPledge: 'pledge.read.failed',
  loadTree: 'tree.load.failed',
  fetchPledges: 'pledges.read.failed',
  fetchSpends: 'spends.read.failed',
  fetchVaultBox: 'vault.box.failed',
  fetchVaultConfig: 'vault.config.failed',
  fetchRegisteredCampaignIds: 'registry.scan.failed',
  enumerateCampaigns: 'campaigns.enumerate.failed',
  isRegistered: 'registry.is-registered.failed',
  verifyDeployment: 'deployment.failed',
} as const

/** The skip event for reads that return an expected absence. `reason` adds the skip reason to the context. */
export const READ_SKIP_EVENTS: Readonly<Partial<Record<SdkReadOperation, { event: string; reason: boolean }>>> = {
  getCampaign: { event: 'campaign.read.skipped', reason: true },
  fetchCampaignHeader: { event: 'campaign.header.skipped', reason: true },
  isRegistered: { event: 'registry.is-registered.skipped', reason: true },
  fetchVaultBox: { event: 'vault.box.missing', reason: false },
}

/** The retry a proof-carrying write logs when a concurrent write moved the tree. */
export const PROOF_RETRY_EVENTS = {
  pledge: 'pledge.proof-retry',
  cancelPledge: 'pledge.cancel.proof-retry',
  refund: 'refund.proof-retry',
} as const

/** Write operations that emit a request event. */
export type SendOperation = keyof typeof WRITE_REQUESTED

/** Operations that log a skip event. */
export type SkipOperation = keyof typeof WRITE_SKIPPED

/** Operations that retry with a fresh proof. */
export type ProofRetryOperation = keyof typeof PROOF_RETRY_EVENTS

// Every operation has a failure event; the read map wins for the deployment check (same value).
const FAILURE_EVENTS: Readonly<Record<SdkOperation | SdkReadOperation, string>> = { ...WRITE_FAILED, ...READ_FAILED }

/**
 * The failure event for a classified error.
 *
 * @param operation The read or write operation.
 * @returns The frozen failure event name.
 */
export function failureEventFor(operation: SdkOperation | SdkReadOperation): string {
  return FAILURE_EVENTS[operation]
}
