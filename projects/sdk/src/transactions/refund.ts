import { microAlgos } from '@algorandfoundation/algokit-utils'
import type { TransactionWithSigner } from 'algosdk'
import { hexToBytes } from 'algosdk'
import type { TransactionComposer, WalletSession } from '../chain/clients.js'
import { campaignClientFor, vaultClientFor, withoutGroupId } from '../chain/clients.js'
import { fail } from '../chain/failure-log.js'
import { fetchMinimumFee } from '../chain/fees.js'
import { waitForIndexerCatchUp, waitForIndexerRound } from '../chain/indexer.js'
import type { VaultBoxView } from '../chain/vault.js'
import { VAULT_BOX_STATUS_FAILED, fetchVaultBox, vaultAddress, vaultBoxRef } from '../chain/vault.js'
import { PAYOUT_INNERS, spendExtraFee } from '../claim-tree/fees.js'
import type { BackerLeaf } from '../claim-tree/index.js'
import { clearTreeCache, loadTree, pathBlobForRefund } from '../claim-tree/index.js'
import { CODES, SdkError, isReroutable } from '../errors.js'
import { EVENTS } from '../events.js'
import { OPERATIONS } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import { logEvent } from '../runtime/log.js'
import type { WriteConfirmation } from './confirmation.js'
import { confirmationFromResult } from './confirmation.js'
import { retryOnStaleProof } from './submit.js'
import { logWriteAttempt, logWriteConfirmed, logWritePrepared } from './write-log.js'

/**
 * Build the refund group without sending it, routing by the fresh vault box: `Open`/missing goes through the campaign, `Failed` goes straight to `vault.refund` (covers post-settle and post-delete).
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @param leaf The leaf to spend (from `fetchMyLeaves`).
 * @returns The composer holding the group, ready to build or send.
 */
async function buildRefundGroup(
  appId: bigint,
  session: WalletSession,
  leaf: BackerLeaf,
): Promise<{ composer: TransactionComposer; route: 'campaign' | 'vault'; minFee: bigint; extraFee: bigint }> {
  const { algorand, vaultAppId } = getSdkConfig()
  // Same signer registration as cancelPledge (see above): without it both the campaign and vault paths fail.
  algorand.account.setSigner(session.address, session.signer)
  const minFee = await fetchMinimumFee(algorand)
  await waitForIndexerCatchUp()
  let box: VaultBoxView | undefined
  try {
    box = await fetchVaultBox(appId)
  } catch (error) {
    if (!(error instanceof SdkError && error.code === CODES.vaultBoxMissing)) throw error
  }
  const vaultRoute = box?.status === VAULT_BOX_STATUS_FAILED
  const tree = await loadTree(appId, vaultAppId, vaultAddress(), { vaultFallback: vaultRoute })
  const path = pathBlobForRefund(tree, leaf.position)
  const txid = hexToBytes(leaf.txidHex)
  const composer = algorand.send.newGroup()
  let extraFee: bigint
  if (vaultRoute) {
    extraFee = spendExtraFee(tree, leaf.position, 1, minFee)
    const vaultClient = vaultClientFor(session)
    composer.addAppCallMethodCall(
      await vaultClient.params.refund({
        args: { app: appId, k: leaf.position, amount: leaf.amount, txid, path },
        sender: session.address,
        appReferences: [appId],
        boxReferences: vaultBoxRef(appId),
        extraFee: microAlgos(extraFee),
      }),
    )
  } else {
    extraFee = spendExtraFee(tree, leaf.position, PAYOUT_INNERS, minFee)
    const client = campaignClientFor(appId, session)
    composer.addAppCallMethodCall(
      await client.params.refund({
        args: { k: leaf.position, amount: leaf.amount, txid, path },
        sender: session.address,
        appReferences: [vaultAppId],
        boxReferences: vaultBoxRef(appId),
        extraFee: microAlgos(extraFee),
      }),
    )
  }
  return { composer, route: vaultRoute ? 'vault' : 'campaign', minFee, extraFee }
}

/**
 * Build the refund group without sending it - unsigned transactions with the session signer attached; `refund` is the build-and-send wrapper.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @param leaf The leaf to spend (from `fetchMyLeaves`).
 * @returns The unsigned group.
 */
export async function refundGroup(appId: bigint, session: WalletSession, leaf: BackerLeaf): Promise<TransactionWithSigner[]> {
  const { composer, route } = await buildRefundGroup(appId, session, leaf)
  const { transactions } = await composer.build()
  logWritePrepared(EVENTS.refundPrepared, appId, transactions.length, { route })
  return withoutGroupId(transactions)
}

/**
 * Refund one pledge after a failed campaign: build the group with `refundGroup` and send it, retrying once when a concurrent spend moved the root.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @param leaf The leaf to spend (from `fetchMyLeaves`).
 * @returns The confirmed transaction ids, round, position, and amount.
 */
export async function refund(appId: bigint, session: WalletSession, leaf: BackerLeaf): Promise<WriteConfirmation> {
  const started = Date.now()
  const attempt = async (): Promise<WriteConfirmation> => {
    const { composer, route, minFee, extraFee } = await buildRefundGroup(appId, session, leaf)
    logWriteAttempt(OPERATIONS.refund, {
      appId,
      sender: session.address,
      position: leaf.position,
      amount: leaf.amount,
      route,
      minFee,
      extraFee,
    })
    const result = await composer.send()
    return confirmationFromResult(result, { position: leaf.position, amount: leaf.amount })
  }

  const outcome = await retryOnStaleProof(attempt, OPERATIONS.refund, appId, { position: leaf.position, amount: leaf.amount })
  let confirmation: WriteConfirmation
  if ('error' in outcome) {
    const classified = outcome.error
    if (!isReroutable(classified)) fail(OPERATIONS.refund, classified)
    logEvent(EVENTS.refundReroute, {
      appId: appId.toString(),
      type: classified.type,
      ...(classified.code === undefined ? {} : { code: classified.code }),
      message: classified.message,
      ...(classified.txId === undefined ? {} : { txId: classified.txId }),
      position: leaf.position,
      amount: leaf.amount.toString(),
    })
    // The box settled or the campaign vanished between our read and the send: re-read the box and route once more.
    const retry = await retryOnStaleProof(attempt, OPERATIONS.refund, appId, { position: leaf.position, amount: leaf.amount })
    if ('error' in retry) fail(OPERATIONS.refund, retry.error)
    confirmation = retry.value
  } else {
    confirmation = outcome.value
  }
  // Our own write superseded the cache: drop it so the UI reload below refetches.
  clearTreeCache()
  if (confirmation.confirmedRound !== undefined) {
    await waitForIndexerRound(confirmation.confirmedRound)
  }
  logWriteConfirmed(OPERATIONS.refund, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
}
