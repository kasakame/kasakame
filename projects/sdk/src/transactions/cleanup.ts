import { microAlgos } from '@algorandfoundation/algokit-utils'
import type { WalletSession } from '../chain/clients.js'
import { vaultClientFor } from '../chain/clients.js'
import { fetchMinimumFee } from '../chain/fees.js'
import { waitForIndexerCatchUpBestEffort } from '../chain/indexer.js'
import type { VaultBoxView } from '../chain/vault.js'
import { fetchVaultBox, vaultBoxRef } from '../chain/vault.js'
import { CODES, SdkError } from '../errors.js'
import { OPERATIONS } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import type { WriteConfirmation } from './confirmation.js'
import { confirmationFromResult } from './confirmation.js'
import { submit } from './submit.js'
import { logWriteAttempt, logWriteConfirmed } from './write-log.js'

/**
 * Settle a failed campaign permissionlessly when the creator is gone; the vault reads the campaign's live global state, so the app must still exist.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @returns The confirmed transaction ids, round, and app id.
 */
export async function settleOpen(appId: bigint, session: WalletSession): Promise<WriteConfirmation> {
  const { algorand } = getSdkConfig()
  const started = Date.now()
  // The AppClient compares the raw sender string, so the supplied signer is otherwise dropped.
  algorand.account.setSigner(session.address, session.signer)
  const minFee = await fetchMinimumFee(algorand)
  logWriteAttempt(OPERATIONS.settleOpen, { appId, sender: session.address, minFee, extraFee: 0n })
  const vaultClient = vaultClientFor(session)
  const result = await submit(
    OPERATIONS.settleOpen,
    () =>
      vaultClient.send.settleOpen({
        args: { app: appId },
        sender: session.address,
        appReferences: [appId],
        boxReferences: vaultBoxRef(appId),
      }),
    appId,
  )
  await waitForIndexerCatchUpBestEffort()
  const confirmation = confirmationFromResult(result, { appId })
  logWriteConfirmed(OPERATIONS.settleOpen, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
}

/**
 * Release a claimed campaign's vault box permissionlessly, recovering its minimum balance to the vault; requires a Claimed box with no outstanding balance, and a missing box is a no-op.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @returns The confirmed transaction ids, round, and app id.
 */
export async function releaseClaimed(appId: bigint, session: WalletSession): Promise<WriteConfirmation> {
  const { algorand } = getSdkConfig()
  const started = Date.now()
  // Same signer registration as claim: the generated client drops its default signer for an explicit sender.
  algorand.account.setSigner(session.address, session.signer)
  const minFee = await fetchMinimumFee(algorand)
  logWriteAttempt(OPERATIONS.releaseClaimed, { appId, sender: session.address, minFee, extraFee: 0n })
  const vaultClient = vaultClientFor(session)
  const result = await submit(
    OPERATIONS.releaseClaimed,
    () =>
      vaultClient.send.releaseClaimed({
        args: { app: appId },
        sender: session.address,
        appReferences: [appId],
        boxReferences: vaultBoxRef(appId),
      }),
    appId,
  )
  await waitForIndexerCatchUpBestEffort()
  const confirmation = confirmationFromResult(result, { appId })
  logWriteConfirmed(OPERATIONS.releaseClaimed, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
}

/**
 * Sweep a settled-failed campaign's residual to the sweep target and release its box once the refund window closes or the box is fully paid out; permissionless.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @returns The confirmed transaction ids, round, app id, and swept residual.
 */
export async function finalize(appId: bigint, session: WalletSession): Promise<WriteConfirmation> {
  const { algorand } = getSdkConfig()
  const started = Date.now()
  const minFee = await fetchMinimumFee(algorand)
  let box: VaultBoxView | undefined
  try {
    box = await fetchVaultBox(appId)
  } catch (error) {
    if (!(error instanceof SdkError && error.code === CODES.vaultBoxMissing)) throw error
  }
  // The residual payment is the only inner transaction; skip its fee when the box is fully paid out or missing.
  const extraInners = box !== undefined && box.paidIn > box.paidOut ? 1n : 0n
  logWriteAttempt(OPERATIONS.finalize, { appId, sender: session.address, minFee, extraFee: extraInners * minFee })
  // The signer must be registered before the generated client resolves it by sender.
  algorand.account.setSigner(session.address, session.signer)
  const vaultClient = vaultClientFor(session)
  const result = await submit(
    OPERATIONS.finalize,
    () =>
      vaultClient.send.finalize({
        args: { app: appId },
        sender: session.address,
        appReferences: [appId],
        boxReferences: vaultBoxRef(appId),
        extraFee: microAlgos(extraInners * minFee),
      }),
    appId,
  )
  await waitForIndexerCatchUpBestEffort()
  const confirmation = confirmationFromResult(result, { appId, amount: box === undefined ? 0n : box.paidIn - box.paidOut })
  logWriteConfirmed(OPERATIONS.finalize, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
}
