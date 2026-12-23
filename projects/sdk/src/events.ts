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
  campaignAbortConfirmed: { name: 'campaign.abort.confirmed', level: 'info', kind: 'lifecycle' },
  campaignAbortFailed: { name: 'campaign.abort.failed', level: 'by-error-type', kind: 'lifecycle' },
  campaignAbortRequested: { name: 'campaign.abort.requested', level: 'debug', kind: 'lifecycle' },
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
  deploymentFailed: { name: 'deployment.failed', level: 'by-error-type', kind: 'lifecycle' },
  deploymentSkipped: { name: 'deployment.skipped', level: 'debug', kind: 'lifecycle' },
  deploymentVerified: { name: 'deployment.verified', level: 'debug', kind: 'lifecycle' },
  feesMinimum: { name: 'fees.minimum', level: 'debug', kind: 'detail' },
  indexerHealthFailed: { name: 'indexer.health-failed', level: 'debug', kind: 'span' },
  indexerRotated: { name: 'indexer.rotated', level: 'warn', kind: 'detail' },
  indexerReplay: { name: 'indexer.replay', level: 'debug', kind: 'detail' },
  indexerTimeout: { name: 'indexer.timeout', level: 'warn', kind: 'span' },
  indexerWaitCaughtUp: { name: 'indexer.wait.caught-up', level: 'debug', kind: 'span' },
  indexerWaitFailed: { name: 'indexer.wait-failed', level: 'warn', kind: 'span' },
  indexerWaitStart: { name: 'indexer.wait.start', level: 'debug', kind: 'span' },
  leavesRead: { name: 'leaves.read', level: 'debug', kind: 'lifecycle' },
  leavesReadFailed: { name: 'leaves.read.failed', level: 'by-error-type', kind: 'lifecycle' },
  myPledgesRead: { name: 'my-pledges.read', level: 'debug', kind: 'lifecycle' },
  myPledgesReadFailed: { name: 'my-pledges.read.failed', level: 'by-error-type', kind: 'lifecycle' },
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
