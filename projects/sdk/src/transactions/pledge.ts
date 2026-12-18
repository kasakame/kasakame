import { microAlgos } from '@algorandfoundation/algokit-utils'
import { CREDIT_EXTRA_INNERS } from '@kasakame/constants'
import type { TransactionWithSigner } from 'algosdk'
import { hexToBytes } from 'algosdk'
import type { TransactionComposer, WalletSession } from '../chain/clients.js'
import { campaignClientFor, vaultClientFor, withoutGroupId } from '../chain/clients.js'
import { fail } from '../chain/failure-log.js'
import { fetchMinimumFee } from '../chain/fees.js'
import { waitForIndexerCatchUp, waitForIndexerCatchUpBestEffort, waitForIndexerRound } from '../chain/indexer.js'
import { fetchVaultConfig, vaultAddress, vaultBoxRef } from '../chain/vault.js'
import { PAYOUT_INNERS, spendExtraFee } from '../claim-tree/fees.js'
import type { BackerLeaf } from '../claim-tree/index.js'
import { MAX_TREE_SIZE, clearTreeCache, frontierForPledge, loadTree, pathBlobForRefund, pledgeOpUpIterations } from '../claim-tree/index.js'
import { CONTRACT_CODES, STATE_CODES } from '../codes.js'
import { SdkError } from '../errors.js'
import { EVENTS } from '../events.js'
import { CANCEL_PLEDGE, PLEDGE } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import type { WriteConfirmation } from './confirmation.js'
import { confirmationFromResult } from './confirmation.js'
import { registrationBox } from './register.js'
import { retryOnStaleProof, submit } from './submit.js'
import { logWriteAttempt, logWriteConfirmed, logWritePrepared } from './write-log.js'

/**
 * Build the pledge group without sending it: atomic [pay, campaign.pledge, vault.credit] with a freshly rebuilt frontier, after the indexer catches up; lag costs an approval plus fees.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @param amountMicroAlgos Pledge amount in microAlgos.
 * @returns The composer holding the group and the new leaf position.
 */
async function buildPledgeGroup(
  appId: bigint,
  session: WalletSession,
  amountMicroAlgos: bigint,
): Promise<{ composer: TransactionComposer; position: number; minFee: bigint; extraFee: bigint }> {
  const initial = getSdkConfig()
  const registry = initial.registryAppId > 0n ? initial.registryAppId : (await fetchVaultConfig()).registryAppId
  if (registry === 0n) {
    throw SdkError.fromCode(STATE_CODES.missingRegistry, 'vault has no Registry configured', { operation: PLEDGE.name, appId })
  }
  const minFee = await fetchMinimumFee(initial.algorand)
  await waitForIndexerCatchUp()
  const tree = await loadTree(appId, initial.vaultAppId, vaultAddress(), { vaultFallback: false })
  const n = BigInt(tree.leaves.length)
  if (n >= MAX_TREE_SIZE) {
    throw SdkError.fromCode(CONTRACT_CODES.campaignReachedMaximumSize, 'campaign reached maximum size', {
      operation: PLEDGE.name,
      appId,
    })
  }
  const { algorand } = getSdkConfig()
  // The manual composer resolves signers by sender address - register the wallet signer on the post-read client first.
  algorand.account.setSigner(session.address, session.signer)
  const campaignClient = campaignClientFor(appId, session, algorand)
  const vaultClient = vaultClientFor(session, algorand)
  const composer = algorand.send.newGroup()
  const opUpFee = BigInt(pledgeOpUpIterations(n)) * minFee
  const creditFee = CREDIT_EXTRA_INNERS * minFee
  composer.addAppCallMethodCall(
    await campaignClient.params.pledge({
      args: {
        payment: await algorand.createTransaction.payment({
          sender: session.address,
          receiver: vaultAddress(),
          amount: microAlgos(amountMicroAlgos),
        }),
        frontier: frontierForPledge(tree),
      },
      sender: session.address,
      extraFee: microAlgos(opUpFee),
    }),
  )
  composer.addAppCallMethodCall(
    await vaultClient.params.credit({
      args: { app: appId, amount: amountMicroAlgos },
      sender: session.address,
      // The first-touch registration check runs inside the vault; the campaign app is the pledge txn before this call.
      appReferences: [registry],
      boxReferences: [...vaultBoxRef(appId), ...registrationBox(appId, registry)],
      extraFee: microAlgos(creditFee),
    }),
  )
  return { composer, position: tree.leaves.length, minFee, extraFee: opUpFee + creditFee }
}

/**
 * Build the pledge group without sending it; transactions come back unsigned with the session signer attached, and `pledge` is the build-and-send wrapper.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @param amountMicroAlgos Pledge amount in microAlgos.
 * @returns The unsigned group.
 */
export async function pledgeGroup(appId: bigint, session: WalletSession, amountMicroAlgos: bigint): Promise<TransactionWithSigner[]> {
  const transactions = await submit(
    PLEDGE,
    async () => {
      const { composer } = await buildPledgeGroup(appId, session, amountMicroAlgos)
      const built = await composer.build()
      logWritePrepared(EVENTS.pledgePrepared, appId, built.transactions.length)
      return built.transactions
    },
    appId,
  )
  return withoutGroupId(transactions)
}

/**
 * Pledge ALGO: build the group with `pledgeGroup` and send it, retrying once when a concurrent pledge moved the frontier.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @param amountMicroAlgos Pledge amount in microAlgos.
 * @returns The confirmed transaction ids, round, leaf position, and amount.
 */
export async function pledge(appId: bigint, session: WalletSession, amountMicroAlgos: bigint): Promise<WriteConfirmation> {
  const started = Date.now()
  const attempt = async (): Promise<WriteConfirmation> => {
    const { composer, position, minFee, extraFee } = await buildPledgeGroup(appId, session, amountMicroAlgos)
    logWriteAttempt(PLEDGE, { appId, sender: session.address, position, amount: amountMicroAlgos, minFee, extraFee })
    const result = await composer.send()
    return confirmationFromResult(result, { position, amount: amountMicroAlgos })
  }

  const outcome = await retryOnStaleProof(attempt, PLEDGE, appId, { amount: amountMicroAlgos })
  if ('error' in outcome) fail(PLEDGE, outcome.error)
  const confirmation = outcome.value
  // Our own write superseded the cache: drop it so the UI reload below refetches.
  clearTreeCache()
  await waitForIndexerCatchUpBestEffort()
  logWriteConfirmed(PLEDGE, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
}

/**
 * Withdraw one pledge before the deadline (backer, while the campaign is open), waiting for the indexer and retrying once when a concurrent spend moved the root.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @param leaf The leaf to spend (from `fetchMyLeaves`).
 * @returns The confirmed transaction ids, round, position, and amount.
 */
export async function cancelPledge(appId: bigint, session: WalletSession, leaf: BackerLeaf): Promise<WriteConfirmation> {
  const started = Date.now()
  const attempt = async (): Promise<WriteConfirmation> => {
    const initial = getSdkConfig()
    const minFee = await fetchMinimumFee(initial.algorand)
    await waitForIndexerCatchUp()
    const tree = await loadTree(appId, initial.vaultAppId, vaultAddress(), { vaultFallback: false })
    const { algorand, vaultAppId } = getSdkConfig()
    // The AppClient drops defaultSigner when sender is passed explicitly (string vs Address identity check), so register globally like pledge/delete.
    algorand.account.setSigner(session.address, session.signer)
    const client = campaignClientFor(appId, session, algorand)
    const extraFee = spendExtraFee(tree, leaf.position, PAYOUT_INNERS, minFee)
    logWriteAttempt(CANCEL_PLEDGE, {
      appId,
      sender: session.address,
      position: leaf.position,
      amount: leaf.amount,
      minFee,
      extraFee,
    })
    const result = await client.send.cancelPledge({
      args: {
        k: leaf.position,
        amount: leaf.amount,
        txid: hexToBytes(leaf.txidHex),
        path: pathBlobForRefund(tree, leaf.position),
      },
      sender: session.address,
      appReferences: [vaultAppId],
      boxReferences: vaultBoxRef(appId),
      extraFee: microAlgos(extraFee),
    })
    return confirmationFromResult(result, { position: leaf.position, amount: leaf.amount })
  }

  const outcome = await retryOnStaleProof(attempt, CANCEL_PLEDGE, appId, { position: leaf.position, amount: leaf.amount })
  if ('error' in outcome) fail(CANCEL_PLEDGE, outcome.error)
  const confirmation = outcome.value
  // Our own write superseded the cache: drop it so the UI reload below refetches.
  clearTreeCache()
  if (confirmation.confirmedRound !== undefined) {
    await waitForIndexerRound(confirmation.confirmedRound)
  }
  logWriteConfirmed(CANCEL_PLEDGE, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
}
