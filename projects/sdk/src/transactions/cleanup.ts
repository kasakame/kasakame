import { microAlgos } from '@algorandfoundation/algokit-utils'
import type { WalletSession } from '../chain/clients.js'
import { vaultClientFor } from '../chain/clients.js'
import { waitForIndexerCatchUpBestEffort } from '../chain/indexer.js'
import { fetchVaultBoxOrUndefined, vaultBoxRef } from '../chain/vault.js'
import { FINALIZE, RELEASE_CLAIMED, SETTLE_OPEN } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import type { WriteConfirmation } from './confirmation.js'
import { confirmationFromResult } from './confirmation.js'
import { prepareWrite, submit } from './submit.js'
import { logWriteAttempt, logWriteConfirmed } from './write-log.js'

/**
 * Settle a failed campaign permissionlessly when the creator is gone; the vault reads the campaign's live global state, so the app must still exist.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @returns The confirmed transaction ids, round, and app id.
 */
export async function settleOpen(appId: bigint, session: WalletSession): Promise<WriteConfirmation> {
  const started = Date.now()
  const { config, minFee } = await prepareWrite(SETTLE_OPEN, appId)
  const { algorand } = config
  // The AppClient compares the raw sender string, so the supplied signer is otherwise dropped.
  algorand.account.setSigner(session.address, session.signer)
  logWriteAttempt(SETTLE_OPEN, { appId, sender: session.address, minFee, extraFee: 0n })
  const vaultClient = vaultClientFor(session)
  const result = await submit(
    SETTLE_OPEN,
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
  logWriteConfirmed(SETTLE_OPEN, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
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
  const started = Date.now()
  const { config, minFee } = await prepareWrite(RELEASE_CLAIMED, appId)
  const { algorand } = config
  // Same signer registration as claim: the generated client drops its default signer for an explicit sender.
  algorand.account.setSigner(session.address, session.signer)
  logWriteAttempt(RELEASE_CLAIMED, { appId, sender: session.address, minFee, extraFee: 0n })
  const vaultClient = vaultClientFor(session)
  const result = await submit(
    RELEASE_CLAIMED,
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
  logWriteConfirmed(RELEASE_CLAIMED, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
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
  const started = Date.now()
  const { minFee } = await prepareWrite(FINALIZE, appId)
  const { result, amount } = await submit(
    FINALIZE,
    async () => {
      const box = await fetchVaultBoxOrUndefined(appId)
      const residual = box === undefined ? 0n : box.paidIn - box.paidOut
      // The residual payment is the only inner transaction; skip its fee when the box is fully paid out or missing.
      const extraInners = residual > 0n ? 1n : 0n
      logWriteAttempt(FINALIZE, { appId, sender: session.address, minFee, extraFee: extraInners * minFee })
      // Re-read after the box lookup so a mid-call rotation registers the signer on the active client.
      const { algorand } = getSdkConfig()
      algorand.account.setSigner(session.address, session.signer)
      const vaultClient = vaultClientFor(session, algorand)
      const sendResult = await vaultClient.send.finalize({
        args: { app: appId },
        sender: session.address,
        appReferences: [appId],
        boxReferences: vaultBoxRef(appId),
        extraFee: microAlgos(extraInners * minFee),
      })
      return { result: sendResult, amount: residual }
    },
    appId,
  )
  await waitForIndexerCatchUpBestEffort()
  const confirmation = confirmationFromResult(result, { appId, amount })
  logWriteConfirmed(FINALIZE, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
}
