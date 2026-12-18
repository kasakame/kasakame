import { microAlgos } from '@algorandfoundation/algokit-utils'
import type { TransactionWithSigner } from 'algosdk'
import { hexToBytes } from 'algosdk'
import type { TransactionComposer, WalletSession } from '../chain/clients.js'
import { campaignClientFor, vaultClientFor, withoutGroupId } from '../chain/clients.js'
import { fail } from '../chain/failure-log.js'
import { fetchMinimumFee } from '../chain/fees.js'
import { waitForIndexerCatchUp, waitForIndexerRound } from '../chain/indexer.js'
import { VAULT_BOX_STATUS_FAILED, fetchVaultBoxOrUndefined, vaultAddress, vaultBoxRef } from '../chain/vault.js'
import { PAYOUT_INNERS, spendExtraFee } from '../claim-tree/fees.js'
import type { BackerLeaf } from '../claim-tree/index.js'
import { clearTreeCache, loadTree, pathBlobForRefund } from '../claim-tree/index.js'
import { CONTRACT_CODES } from '../codes.js'
import type { SdkError } from '../errors.js'
import { isReroutable } from '../errors.js'
import { EVENTS } from '../events.js'
import { REFUND } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import { logEvent } from '../runtime/log.js'
import type { WriteConfirmation } from './confirmation.js'
import { confirmationFromResult } from './confirmation.js'
import { retryOnStaleProof, submit } from './submit.js'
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
  const initial = getSdkConfig()
  const minFee = await fetchMinimumFee(initial.algorand)
  await waitForIndexerCatchUp()
  const box = await fetchVaultBoxOrUndefined(appId)
  const vaultRoute = box?.status === VAULT_BOX_STATUS_FAILED
  const tree = await loadTree(appId, initial.vaultAppId, vaultAddress(), { vaultFallback: vaultRoute })
  const path = pathBlobForRefund(tree, leaf.position)
  const txid = hexToBytes(leaf.txidHex)
  const { algorand, vaultAppId } = getSdkConfig()
  // Same post-read signer registration as cancelPledge: without it both the campaign and vault paths fail after rotation.
  algorand.account.setSigner(session.address, session.signer)
  const composer = algorand.send.newGroup()
  let extraFee: bigint
  if (vaultRoute) {
    extraFee = spendExtraFee(tree, leaf.position, 1, minFee)
    const vaultClient = vaultClientFor(session, algorand)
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
    const client = campaignClientFor(appId, session, algorand)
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
  const transactions = await submit(
    REFUND,
    async () => {
      const { composer, route } = await buildRefundGroup(appId, session, leaf)
      const built = await composer.build()
      logWritePrepared(EVENTS.refundPrepared, appId, built.transactions.length, { route })
      return built.transactions
    },
    appId,
  )
  return withoutGroupId(transactions)
}

async function canRerouteRefund(appId: bigint, error: SdkError): Promise<boolean> {
  if (isReroutable(error)) return true
  if (error.code !== CONTRACT_CODES.deadlineHasNotPassed) return false
  // Creator abort() settles the vault box to Failed before the deadline, turning a campaign-route refund into a vault-route refund.
  const box = await fetchVaultBoxOrUndefined(appId).catch(() => undefined)
  return box?.status === VAULT_BOX_STATUS_FAILED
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
    logWriteAttempt(REFUND, {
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

  const outcome = await retryOnStaleProof(attempt, REFUND, appId, { position: leaf.position, amount: leaf.amount })
  let confirmation: WriteConfirmation
  if ('error' in outcome) {
    const classified = outcome.error
    if (!(await canRerouteRefund(appId, classified))) fail(REFUND, classified)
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
    const retry = await retryOnStaleProof(attempt, REFUND, appId, { position: leaf.position, amount: leaf.amount })
    if ('error' in retry) fail(REFUND, retry.error)
    confirmation = retry.value
  } else {
    confirmation = outcome.value
  }
  // Our own write superseded the cache: drop it so the UI reload below refetches.
  clearTreeCache()
  if (confirmation.confirmedRound !== undefined) {
    await waitForIndexerRound(confirmation.confirmedRound)
  }
  logWriteConfirmed(REFUND, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
}
