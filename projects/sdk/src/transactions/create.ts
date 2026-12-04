import {
  MAX_CAMPAIGN_DURATION_SECONDS,
  MAX_GOAL_MICRO_ALGOS,
  MAX_METADATA_URI_BYTES,
  MAX_TITLE_BYTES,
  MIN_CAMPAIGN_DURATION_SECONDS,
  MIN_GOAL_MICRO_ALGOS,
} from '@kasakame/constants'
import type { WalletSession } from '../chain/clients.js'
import { CampaignFactory } from '../chain/clients.js'
import { fetchChainTimestamp } from '../chain/clock.js'
import { failValidation, logFailure } from '../chain/failure-log.js'
import { fetchMinimumFee } from '../chain/fees.js'
import { waitForIndexerCatchUpBestEffort } from '../chain/indexer.js'
import { verifyDeployment } from '../chain/verify.js'
import type { SdkError } from '../errors.js'
import { getSdkConfig } from '../runtime/config.js'
import { getSdkLogger } from '../runtime/log.js'
import type { WriteConfirmation } from './confirmation.js'
import { confirmationFromResult } from './confirmation.js'
import { sendRegistration } from './register.js'
import { send, submit } from './submit.js'
import { logWriteConfirmed, logWriteSkipped } from './write-log.js'

/** Outcome of the registration step that follows a successful create. */
export type CampaignRegistrationResult =
  { ok: true; txIds: string[] } | { ok: true; skipped: true; reason: 'already-registered' | 'no-registry' } | { ok: false; error: SdkError }

/** Result of `createCampaign`: the campaign exists, and `registration` records the separate Registry step. */
export interface CreateCampaignResult extends WriteConfirmation {
  appId: bigint
  appAddress: string
  registration: CampaignRegistrationResult
}

interface CreateFields {
  titleBytes: Uint8Array
  metadataUriBytes: Uint8Array
}

function validateCreateFields(title: string, metadataUri: string, goalMicroAlgos: bigint, context: Record<string, unknown>): CreateFields {
  const titleBytes = new TextEncoder().encode(title)
  if (titleBytes.length === 0) failValidation('invalid-title', 'title is required', 'createCampaign', context)
  if (titleBytes.length > MAX_TITLE_BYTES) {
    failValidation('invalid-title', `title must be at most ${String(MAX_TITLE_BYTES)} bytes`, 'createCampaign', context)
  }
  const metadataUriBytes = new TextEncoder().encode(metadataUri)
  if (metadataUriBytes.length > MAX_METADATA_URI_BYTES) {
    failValidation('invalid-metadata', `metadata URI must be at most ${String(MAX_METADATA_URI_BYTES)} bytes`, 'createCampaign', context)
  }
  if (goalMicroAlgos < MIN_GOAL_MICRO_ALGOS || goalMicroAlgos > MAX_GOAL_MICRO_ALGOS) {
    failValidation(
      'invalid-goal',
      `goal must be between ${String(MIN_GOAL_MICRO_ALGOS)} and ${String(MAX_GOAL_MICRO_ALGOS)} microAlgos`,
      'createCampaign',
      context,
    )
  }
  return { titleBytes, metadataUriBytes }
}

function validateCreateDeadline(deadlineSeconds: bigint, now: bigint, context: Record<string, unknown>): void {
  const earliestDeadline = now + BigInt(MIN_CAMPAIGN_DURATION_SECONDS)
  const latestDeadline = now + BigInt(MAX_CAMPAIGN_DURATION_SECONDS)
  if (deadlineSeconds < earliestDeadline || deadlineSeconds > latestDeadline) {
    failValidation(
      'invalid-deadline',
      `deadline must be between ${String(earliestDeadline)} and ${String(latestDeadline)} (chain time ${String(now)})`,
      'createCampaign',
      context,
    )
  }
}

async function registerCreatedCampaign(appId: bigint, session: WalletSession, registryAppId: bigint): Promise<CampaignRegistrationResult> {
  if (registryAppId === 0n) {
    logWriteSkipped('registerCampaign', appId, 'no-registry')
    return { ok: true, skipped: true, reason: 'no-registry' }
  }
  const started = Date.now()
  const outcome = await send('registerCampaign', () => sendRegistration(appId, session), appId)
  if ('error' in outcome) {
    const classified = outcome.error
    if (classified.code === 'campaign-already-registered') {
      logWriteSkipped('registerCampaign', appId, 'already-registered', {
        message: classified.message,
        ...(classified.txId === undefined ? {} : { txId: classified.txId }),
      })
      return { ok: true, skipped: true, reason: 'already-registered' }
    }
    logFailure('registerCampaign', classified)
    return { ok: false, error: classified }
  }
  const confirmation = confirmationFromResult(outcome.value)
  logWriteConfirmed('registerCampaign', appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return { ok: true, txIds: confirmation.txIds }
}

/**
 * Deploy a new campaign: create, then register with the Registry; nothing is funded. When registration fails the campaign still exists with `registered: false`, and `registerCampaign` retries it.
 *
 * @param session Wallet session holding the signer and address.
 * @param title Short campaign title (stored on-chain).
 * @param metadataUri URI of the off-chain campaign metadata.
 * @param goalMicroAlgos Funding target in microAlgos.
 * @param deadlineSeconds Deadline as a UNIX timestamp (seconds).
 * @returns The new app id, escrow address, and the nested registration result.
 */
export async function createCampaign(
  session: WalletSession,
  title: string,
  metadataUri: string,
  goalMicroAlgos: bigint,
  deadlineSeconds: bigint,
): Promise<CreateCampaignResult> {
  const operationStarted = Date.now()
  const { algorand, registryAppId, vaultAppId } = getSdkConfig()
  const createContext = {
    creator: session.address,
    title,
    goalMicroAlgos: goalMicroAlgos.toString(),
    deadlineSeconds: deadlineSeconds.toString(),
    metadataUri,
  }
  const { titleBytes, metadataUriBytes } = validateCreateFields(title, metadataUri, goalMicroAlgos, createContext)
  const now = await fetchChainTimestamp()
  validateCreateDeadline(deadlineSeconds, now, createContext)
  await verifyDeployment()
  const campaignFactory = new CampaignFactory({
    algorand,
    defaultSender: session.address,
    defaultSigner: session.signer,
  })

  const started = Date.now()
  const minFee = await fetchMinimumFee(algorand)
  getSdkLogger().debug('campaign.create.requested', { ...createContext, minFee: minFee.toString(), extraFee: '0' })
  const sendResult = await submit(
    'createCampaign',
    () =>
      campaignFactory.send.create.create({
        args: {
          vault: vaultAppId,
          title: titleBytes,
          metadataUri: metadataUriBytes,
          goal: goalMicroAlgos,
          deadline: deadlineSeconds,
        },
        appReferences: [vaultAppId],
      }),
    undefined,
    createContext,
  )
  const createDurationMs = Date.now() - started

  const { appId } = sendResult.result
  const appAddress = sendResult.result.appAddress.toString()
  const confirmation = confirmationFromResult(sendResult.result)
  logWriteConfirmed('createCampaign', appId, confirmation, { sender: session.address, durationMs: createDurationMs }, { appAddress })
  const registration = await registerCreatedCampaign(appId, session, registryAppId)

  // Best-effort: both writes are confirmed; the next read retries if the indexer is briefly behind.
  await waitForIndexerCatchUpBestEffort()
  getSdkLogger().info('campaign.create.completed', {
    appId: appId.toString(),
    appAddress,
    ...createContext,
    registered: registration.ok,
    createTxIds: confirmation.txIds,
    ...(registration.ok && !('skipped' in registration) ? { registerTxIds: registration.txIds } : {}),
    durationMs: Date.now() - operationStarted,
  })

  return {
    ...confirmation,
    appId,
    appAddress,
    registration,
  }
}
