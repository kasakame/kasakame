import { getApplicationAddress } from 'algosdk'
import { logReadSuccess, read } from '../../chain/reads.js'
import { EVENTS } from '../../events.js'
import { OPERATIONS } from '../../operations.js'
import { getSdkConfig } from '../../runtime/config.js'
import { logEvent } from '../../runtime/log.js'
import type { TreeState } from '../tree.js'
import { appendLeaf, emptyTree, nullLeaf } from '../tree.js'
import { emptyReplayStats } from './cache.js'
import type { SpendOptions } from './events.js'
import { loadPledges, loadSpends } from './events.js'

/** The viewer's live leaf: an unspent pledge position they own, with the payment TxID a proof needs. */
export interface BackerLeaf {
  /** Leaf position in the campaign tree. */
  position: number
  /** Pledged amount, in microAlgos. */
  amount: bigint
  /** Pledge payment transaction ID, hex. */
  txidHex: string
}

/**
 * Load a campaign's full tree state from the indexer: replay pledges in chain order, then null every spent position.
 *
 * @param campaignId Campaign application id.
 * @param vaultId Vault application id.
 * @param vaultAddress Vault app address (the pledge payment receiver).
 * @param options Vault fallback control.
 * @returns The live tree state.
 */
export function loadTree(campaignId: bigint, vaultId: bigint, vaultAddress: string, options: SpendOptions = {}): Promise<TreeState> {
  return read({ operation: OPERATIONS.loadTree, appId: campaignId }, () => loadTreeState(campaignId, vaultId, vaultAddress, options))
}

async function loadTreeState(campaignId: bigint, vaultId: bigint, vaultAddress: string, options: SpendOptions): Promise<TreeState> {
  const started = Date.now()
  const stats = emptyReplayStats()
  const pledges = await loadPledges(campaignId, vaultAddress, stats)
  let state = emptyTree()
  for (const pledge of pledges) {
    state = appendLeaf(state, { backer: pledge.backer, amount: pledge.amount, txidHex: pledge.txidHex })
  }
  const amounts = new Map(pledges.map((p, index) => [index, p.amount] as const))
  const spends = await loadSpends(campaignId, vaultId, options, stats)
  for (const spend of spends) {
    const amount = amounts.get(spend.position) ?? 0n
    state = nullLeaf(state, spend.position, amount)
  }
  logEvent(EVENTS.indexerReplay, { campaignId: campaignId.toString(), pages: stats.pages, blocks: stats.blocks })
  logReadSuccess(OPERATIONS.loadTree, {
    campaignId: campaignId.toString(),
    pledges: pledges.length,
    spends: spends.length,
    n: state.leaves.length,
    raised: state.raised.toString(),
    cacheHits: stats.cacheHits,
    durationMs: Date.now() - started,
  })
  return state
}

/**
 * The viewer's live leaves: pledge positions they own whose leaf is not yet nulled, driving per-leaf refund/cancel buttons and the pledge total.
 *
 * @param campaignId Campaign application id.
 * @param address Viewer address.
 * @param options Vault fallback control.
 * @returns Live leaves owned by the viewer, with positions, amounts, and payment TxIDs for proofs.
 */
export function fetchMyLeaves(campaignId: bigint, address: string, options: SpendOptions = {}): Promise<BackerLeaf[]> {
  return read({ operation: OPERATIONS.fetchMyLeaves, appId: campaignId }, () => loadMyLeaves(campaignId, address, options))
}

/**
 * Load the viewer's live leaves without classification; the public reads wrap this call.
 *
 * @param campaignId Campaign application id.
 * @param address Viewer address.
 * @param options Vault fallback control.
 * @returns Live leaves owned by the viewer.
 */
export async function loadMyLeaves(campaignId: bigint, address: string, options: SpendOptions = {}): Promise<BackerLeaf[]> {
  const { vaultAppId } = getSdkConfig()
  const vaultAddress = getApplicationAddress(vaultAppId).toString()
  const stats = emptyReplayStats()
  const pledges = await loadPledges(campaignId, vaultAddress, stats)
  const spent = new Set((await loadSpends(campaignId, vaultAppId, options, stats)).map((spend) => spend.position))
  const leaves = pledges
    .map((pledge, index) => ({ ...pledge, position: index }))
    .filter((pledge) => pledge.backer === address && !spent.has(pledge.position))
    .map(({ position, amount, txidHex }) => ({ position, amount, txidHex }))
  logEvent(EVENTS.indexerReplay, { campaignId: campaignId.toString(), pages: stats.pages, blocks: stats.blocks })
  logReadSuccess(OPERATIONS.fetchMyLeaves, { campaignId: campaignId.toString(), address, count: leaves.length })
  return leaves
}
