import type { CampaignViewModel } from '../../../lib/campaign'
import type { BackerLeaf } from '../../../lib/transaction'

const PERCENT = 100

/** Viewer leaves paired with the wallet address they belong to. */
export interface LeafState {
  /** Wallet address the leaves were fetched for. */
  address: string | null
  /** Live leaves owned by that address. */
  items: BackerLeaf[]
  /** True when the latest read for this address failed; items may be stale. */
  error: boolean
}

interface CampaignFlags {
  leaves: BackerLeaf[]
  leavesError: boolean
  percent: number
  canPledge: boolean
  canClaim: boolean
  canRefund: boolean
  canCancelPledge: boolean
  canDelete: boolean
}

function leavesFor(leafState: LeafState, activeAddress: string | null): { leaves: BackerLeaf[]; error: boolean } {
  const matches = leafState.address === activeAddress
  return { leaves: matches ? leafState.items : [], error: matches && leafState.error }
}

/**
 * Attach the viewer's total from the same leaves the action buttons use, so a detail view replays them once.
 *
 * @param campaign The campaign read, or null.
 * @param leaves The viewer's live leaves.
 * @returns The campaign with the leaf-derived total, or without a total when the viewer has no live leaves.
 */
export function withViewerPledge(campaign: CampaignViewModel | null, leaves: BackerLeaf[]): CampaignViewModel | null {
  if (campaign === null) return null
  const base = { ...campaign }
  delete base.myPledgeMicroAlgos
  const total = leaves.reduce((sum, leaf) => sum + leaf.amount, 0n)
  return total > 0n ? { ...base, myPledgeMicroAlgos: total } : base
}

function isCampaignCreator(campaign: CampaignViewModel | null, activeAddress: string | null, connected: boolean): boolean {
  return connected && campaign !== null && campaign.creator !== '' && activeAddress === campaign.creator
}

/**
 * Derive the viewer's action availability and funding progress from a campaign and leaf read.
 *
 * @param campaign The campaign read, or null.
 * @param leafState The viewer's leaf state.
 * @param activeAddress Connected wallet address, or null.
 * @param connected Whether a wallet session is signer-ready.
 * @returns Display and action flags for the detail view.
 */
export function campaignFlags(
  campaign: CampaignViewModel | null,
  leafState: LeafState,
  activeAddress: string | null,
  connected: boolean,
): CampaignFlags {
  const isCreator = isCampaignCreator(campaign, activeAddress, connected)
  const { leaves, error: leavesError } = leavesFor(leafState, activeAddress)
  if (campaign === null) {
    return {
      leaves,
      leavesError,
      percent: 0,
      canPledge: false,
      canClaim: false,
      canRefund: false,
      canCancelPledge: false,
      canDelete: false,
    }
  }
  const hasPledge = leaves.length > 0
  const canPledge = campaign.status === 'open' && connected && !isCreator
  const canClaim = campaign.status === 'successful' && !campaign.claimed && isCreator
  const canRefund = campaign.status === 'failed' && connected && hasPledge
  const canCancelPledge = campaign.status === 'open' && connected && hasPledge
  const canDelete = isCreator && (campaign.status === 'failed' || campaign.claimed || campaign.raisedMicroAlgos === 0n)
  const percent = campaign.goalMicroAlgos > 0n ? Number((campaign.raisedMicroAlgos * BigInt(PERCENT)) / campaign.goalMicroAlgos) : 0
  return { leaves, leavesError, percent, canPledge, canClaim, canRefund, canCancelPledge, canDelete }
}
