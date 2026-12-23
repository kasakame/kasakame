import { MAX_TREE_SIZE } from '@kasakame/constants'
import type { CampaignApplication } from './decode.js'
import { campaignState, campaignStatusFromRaw, optionalStartsAt } from './decode.js'

/** Display status derived from a campaign's raw status, deadline, and funding. */
export type CampaignStatus = 'open' | 'successful' | 'failed'

/** A campaign's display fields plus the connected wallet's live pledge. */
export interface CampaignViewModel {
  /** Application id - the campaign's unique identifier. */
  id: bigint
  /** Campaign creator address. */
  creator: string
  /** Short campaign title, stored on-chain. */
  title: string
  /** URI pointing to the off-chain campaign metadata (description, image, category). */
  metadataUri: string
  /** Funding target, in microAlgos. */
  goalMicroAlgos: bigint
  /** Total live pledge amount, in microAlgos. */
  raisedMicroAlgos: bigint
  /** Deadline as a UNIX timestamp (seconds). */
  deadlineSeconds: bigint
  /** Optional start time as a UNIX timestamp (seconds); omitted when the campaign opens immediately. */
  startsAtSeconds?: bigint
  /** Optional funding cap, in microAlgos; omitted when uncapped. */
  hardCapMicroAlgos?: bigint
  /** Remaining pledge room before hitting `hardCapMicroAlgos`, in microAlgos; omitted when uncapped. */
  remainingCapacityMicroAlgos?: bigint
  /** Derived display status. `successful` is computed, never stored on-chain. */
  status: CampaignStatus
  /** True once the creator claimed (raw Claimed status); `status` is 'successful' for both claimable and claimed campaigns. */
  claimed: boolean
  /** The connected wallet's live pledge total (microAlgos), or undefined if it has no live leaves. */
  myPledgeMicroAlgos?: bigint | undefined
  /** True when the application was deleted on-chain (global state is gone; only history remains). */
  deleted?: boolean
}

/** A campaign's immutable creation metadata plus its live total and raw status. */
export interface CampaignHeader {
  /** Application id - the campaign's unique identifier. */
  id: bigint
  /** Campaign creator address. */
  creator: string
  /** Short campaign title, stored on-chain. */
  title: string
  /** URI pointing to the off-chain campaign metadata (description, image, category). */
  metadataUri: string
  /** Funding target, in microAlgos. */
  goalMicroAlgos: bigint
  /** Deadline as a UNIX timestamp (seconds). */
  deadlineSeconds: bigint
  /** Optional start time as a UNIX timestamp (seconds); omitted when the campaign opens immediately. */
  startsAtSeconds?: bigint
  /** Optional funding cap, in microAlgos; omitted when uncapped. */
  hardCapMicroAlgos?: bigint
  /** Live pledge total; from globals for live campaigns, vault `paidIn - paidOut` once deleted. */
  raisedMicroAlgos: bigint
  /** Raw on-chain status byte (open/failed/claimed), kept for completeness. */
  status: 'open' | 'failed' | 'claimed'
  /** Current tree position count; undefined for deleted campaigns, whose globals are gone. */
  n?: bigint
  /** True when the application was deleted on-chain (global state is gone; fields recovered from history). */
  deleted: boolean
}

/**
 * Derive the three-value display word from a campaign header; raw `status`/`deleted` stay on the header for consumers that need them.
 *
 * @param header Campaign header from `fetchCampaignHeader`.
 * @param nowSeconds Current UNIX timestamp (seconds).
 * @returns The derived display status.
 */
export function campaignStatus(header: CampaignHeader, nowSeconds: bigint): 'open' | 'successful' | 'failed' {
  if (header.status === 'claimed') return 'successful'
  if (header.status === 'failed' || header.deleted) return 'failed'
  if ((header.n ?? 0n) >= MAX_TREE_SIZE && header.raisedMicroAlgos < header.goalMicroAlgos) return 'failed'
  if (header.deadlineSeconds <= nowSeconds) {
    return header.raisedMicroAlgos >= header.goalMicroAlgos ? 'successful' : 'failed'
  }
  return 'open'
}

function optionalCapacity(
  hardCap: bigint | undefined,
  raised: bigint,
): { hardCapMicroAlgos?: bigint; remainingCapacityMicroAlgos?: bigint } {
  if (hardCap === undefined || hardCap === 0n) return {}
  return {
    hardCapMicroAlgos: hardCap,
    remainingCapacityMicroAlgos: hardCap > raised ? hardCap - raised : 0n,
  }
}

/**
 * Map a campaign header to a view model, deriving the display status; deleted campaigns take this path too, so every consumer renders the same recovered fields.
 *
 * @param header Campaign header, live or recovered from history.
 * @param nowSeconds Current UNIX timestamp (seconds).
 * @returns The campaign view model.
 */
export function campaignFromHeader(header: CampaignHeader, nowSeconds: bigint): CampaignViewModel {
  return {
    id: header.id,
    creator: header.creator,
    title: header.title,
    metadataUri: header.metadataUri,
    goalMicroAlgos: header.goalMicroAlgos,
    raisedMicroAlgos: header.raisedMicroAlgos,
    deadlineSeconds: header.deadlineSeconds,
    ...optionalStartsAt(header.startsAtSeconds),
    ...optionalCapacity(header.hardCapMicroAlgos, header.raisedMicroAlgos),
    status: campaignStatus(header, nowSeconds),
    claimed: header.status === 'claimed',
    deleted: header.deleted,
  }
}

/**
 * Map an algod or indexer application to a `CampaignViewModel`, or undefined when it is not a campaign.
 *
 * @param app Application to map.
 * @param nowSeconds Current UNIX timestamp (seconds).
 * @param myPledgeMicroAlgos Viewer's pledge, if already fetched.
 * @returns The campaign view model, or undefined for a non-campaign application.
 */
export function campaignFromApplication(
  app: CampaignApplication,
  nowSeconds: bigint,
  myPledgeMicroAlgos?: bigint,
): CampaignViewModel | undefined {
  const state = campaignState(app)
  if (state === undefined) return undefined
  const chainStatus = campaignStatusFromRaw(state.status, app.id)

  const viewModel: CampaignViewModel = {
    id: app.id,
    creator: state.creator,
    title: state.title,
    metadataUri: state.metadataUri,
    goalMicroAlgos: state.goal,
    raisedMicroAlgos: state.raised,
    deadlineSeconds: state.deadline,
    ...optionalStartsAt(state.startsAt),
    ...optionalCapacity(state.hardCap, state.raised),
    status: campaignStatus(
      {
        id: app.id,
        creator: state.creator,
        title: state.title,
        metadataUri: state.metadataUri,
        goalMicroAlgos: state.goal,
        deadlineSeconds: state.deadline,
        raisedMicroAlgos: state.raised,
        status: chainStatus,
        n: state.n,
        deleted: app.deleted === true,
      },
      nowSeconds,
    ),
    claimed: chainStatus === 'claimed',
  }
  if (myPledgeMicroAlgos !== undefined) {
    viewModel.myPledgeMicroAlgos = myPledgeMicroAlgos
  }
  return viewModel
}
