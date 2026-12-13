import { getApplicationAddress } from 'algosdk'
import { read, startRead } from '../../chain/reads.js'
import { EVENTS } from '../../events.js'
import { FETCH_MY_LEAVES, LOAD_TREE } from '../../operations.js'
import { getSdkConfig } from '../../runtime/config.js'
import { logEvent } from '../../runtime/log.js'
import type { TreeState } from '../tree.js'
import { leafFor, treeFrontier, zeroLeaf } from '../tree.js'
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
  return read({ operation: LOAD_TREE, appId: campaignId }, () => loadTreeState(campaignId, vaultId, vaultAddress, options))
}

async function loadTreeState(campaignId: bigint, vaultId: bigint, vaultAddress: string, options: SpendOptions): Promise<TreeState> {
  const readLog = startRead(LOAD_TREE)
  const stats = emptyReplayStats()
  const pledges = await loadPledges(campaignId, vaultAddress, stats)
  const leaves = pledges.map((pledge) => leafFor(pledge.backer, pledge.amount, pledge.txidHex))
  const amounts = pledges.map((pledge) => pledge.amount)
  let raised = pledges.reduce((sum, pledge) => sum + pledge.amount, 0n)
  const spends = await loadSpends(campaignId, vaultId, options, stats)
  for (const spend of spends) {
    const amount = amounts[spend.position]
    if (amount === undefined) throw new RangeError(`unknown position: ${spend.position.toString()}`)
    leaves[spend.position] = zeroLeaf()
    raised -= amount
  }
  const state: TreeState = { leaves, raised, frontier: treeFrontier({ leaves, raised }) }
  logEvent(EVENTS.indexerReplay, { campaignId: campaignId.toString(), pages: stats.pages, blocks: stats.blocks })
  readLog.success({
    campaignId: campaignId.toString(),
    pledges: pledges.length,
    spends: spends.length,
    n: state.leaves.length,
    raised: state.raised.toString(),
    cacheHits: stats.cacheHits,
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
  return read({ operation: FETCH_MY_LEAVES, appId: campaignId }, () => loadMyLeaves(campaignId, address, options))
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
  const readLog = startRead(FETCH_MY_LEAVES)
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
  readLog.success({ campaignId: campaignId.toString(), address, count: leaves.length })
  return leaves
}
