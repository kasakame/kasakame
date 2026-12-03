import { microAlgos } from '@algorandfoundation/algokit-utils'
import { CREDIT_EXTRA_INNERS, MAX_PLEDGE_MICRO_ALGOS, MIN_PLEDGE_MICRO_ALGOS } from '@kasakame/constants'
import type { TransactionWithSigner } from 'algosdk'
import { hexToBytes } from 'algosdk'
import type { TransactionComposer, WalletSession } from '../chain/clients.js'
import { campaignClientFor, vaultClientFor, withoutGroupId } from '../chain/clients.js'
import { SdkError, classifyChainError, throwSdkError } from '../chain/errors.js'
import { minimumFee } from '../chain/fees.js'
import { waitForIndexerCatchUp, waitForIndexerCatchUpBestEffort, waitForIndexerRound } from '../chain/indexer.js'
import { vaultAddress, vaultBoxRef } from '../chain/vault.js'
import { PAYOUT_INNERS, spendExtraFee } from '../claim-tree/fees.js'
import type { BackerLeaf } from '../claim-tree/index.js'
import { MAX_TREE_SIZE, clearTreeCache, frontierForPledge, loadTree, pathBlobForRefund, pledgeOpUpIterations } from '../claim-tree/index.js'
import { getSdkConfig } from '../runtime/config.js'
import type { WriteConfirmation } from './confirmation.js'
import { writeConfirmation } from './confirmation.js'
import { registrationBox } from './register.js'
import { submitWithFreshProof } from './submit.js'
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
  const { algorand, registryAppId, vaultAppId } = getSdkConfig()
  if (amountMicroAlgos < MIN_PLEDGE_MICRO_ALGOS || amountMicroAlgos > MAX_PLEDGE_MICRO_ALGOS) {
    throw new SdkError(
      'validation',
      `pledge amount must be between ${String(MIN_PLEDGE_MICRO_ALGOS)} and ${String(MAX_PLEDGE_MICRO_ALGOS)} microAlgos`,
      { operation: 'pledge', appId },
    )
  }
  const minFee = await minimumFee(algorand)
  // The manual composer resolves signers by sender address - register the wallet signer for this address first.
  algorand.account.setSigner(session.address, session.signer)
  await waitForIndexerCatchUp()
  const tree = await loadTree(appId, vaultAppId, vaultAddress(), { vaultFallback: false })
  const n = BigInt(tree.leaves.length)
  if (n >= MAX_TREE_SIZE) {
    throw new SdkError('chain-state', 'campaign reached its maximum size; it can no longer accept pledges', {
      code: 'campaign-max-size',
      operation: 'pledge',
      appId,
    })
  }
  const campaignClient = campaignClientFor(appId, session)
  const vaultClient = vaultClientFor(session)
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
      appReferences: [registryAppId],
      boxReferences: [...vaultBoxRef(appId), ...registrationBox(appId)],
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
  const { composer } = await buildPledgeGroup(appId, session, amountMicroAlgos)
  const { transactions } = await composer.build()
  logWritePrepared('pledgeGroup', appId, transactions.length)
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
    logWriteAttempt('pledge', { appId, sender: session.address, position, amount: amountMicroAlgos, minFee, extraFee })
    const result = await composer.send()
    return writeConfirmation(result, { position, amount: amountMicroAlgos })
  }

  let confirmation: WriteConfirmation
  try {
    confirmation = await submitWithFreshProof(attempt, 'pledge', appId, { amount: amountMicroAlgos })
  } catch (error) {
    throwSdkError('pledge', classifyChainError(error, { operation: 'pledge', appId }))
  }
  // Our own write superseded the cache: drop it so the UI reload below refetches.
  clearTreeCache()
  await waitForIndexerCatchUpBestEffort()
  logWriteConfirmed('pledge', appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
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
  const { algorand, vaultAppId } = getSdkConfig()
  const started = Date.now()
  // The AppClient drops defaultSigner when sender is passed explicitly (string vs Address identity check), so register globally like pledge/delete.
  algorand.account.setSigner(session.address, session.signer)
  const minFee = await minimumFee(algorand)
  const attempt = async (): Promise<WriteConfirmation> => {
    await waitForIndexerCatchUp()
    const tree = await loadTree(appId, vaultAppId, vaultAddress(), { vaultFallback: false })
    const client = campaignClientFor(appId, session)
    const extraFee = spendExtraFee(tree, leaf.position, PAYOUT_INNERS, minFee)
    logWriteAttempt('cancelPledge', {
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
    return writeConfirmation(result, { position: leaf.position, amount: leaf.amount })
  }

  let confirmation: WriteConfirmation
  try {
    confirmation = await submitWithFreshProof(attempt, 'cancelPledge', appId, { position: leaf.position, amount: leaf.amount })
  } catch (error) {
    throwSdkError('cancelPledge', classifyChainError(error, { operation: 'cancelPledge', appId }))
  }
  // Our own write superseded the cache: drop it so the UI reload below refetches.
  clearTreeCache()
  if (confirmation.confirmedRound !== undefined) {
    await waitForIndexerRound(confirmation.confirmedRound)
  }
  logWriteConfirmed('cancelPledge', appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
}
