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
import { classifyChainError, isAlreadyRegisteredError, logSdkFailure, validationError } from '../chain/errors.js'
import { minimumFee } from '../chain/fees.js'
import { waitForIndexerCatchUpBestEffort } from '../chain/indexer.js'
import { verifyDeployment } from '../chain/verify.js'
import { getSdkConfig } from '../runtime/config.js'
import { sdkLogger } from '../runtime/log.js'
import type { SdkError } from '../runtime/sdk-error.js'
import type { WriteConfirmation } from './confirmation.js'
import { writeConfirmation } from './confirmation.js'
import { sendRegister } from './register.js'
import { classifySubmission, submitWithClassification } from './submit.js'
import { logWriteConfirmed, logWriteSkipped } from './write-log.js'

/** Result of `createCampaign`: the campaign exists, and `registered` is false when the Registry step failed. */
export interface CreateCampaignResult extends WriteConfirmation {
  appId: bigint
  appAddress: string
  /** True when registration landed, or when no Registry is configured. */
  registered: boolean
  /** The classified Registry failure when `registered` is false. */
  registerError?: SdkError
  /** Base32 transaction ids for the registration group, when it landed. */
  registerTxIds?: string[]
}

interface CreateFields {
  titleBytes: Uint8Array
  metadataUriBytes: Uint8Array
}

function validateCreateFields(title: string, metadataUri: string, goalMicroAlgos: bigint, context: Record<string, unknown>): CreateFields {
  const titleBytes = new TextEncoder().encode(title)
  if (titleBytes.length === 0) validationError('title is required', 'createCampaign', context)
  if (titleBytes.length > MAX_TITLE_BYTES) {
    validationError(`title must be at most ${String(MAX_TITLE_BYTES)} bytes`, 'createCampaign', context)
  }
  const metadataUriBytes = new TextEncoder().encode(metadataUri)
  if (metadataUriBytes.length > MAX_METADATA_URI_BYTES) {
    validationError(`metadata URI must be at most ${String(MAX_METADATA_URI_BYTES)} bytes`, 'createCampaign', context)
  }
  if (goalMicroAlgos < MIN_GOAL_MICRO_ALGOS || goalMicroAlgos > MAX_GOAL_MICRO_ALGOS) {
    validationError(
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
    validationError(
      `deadline must be between ${String(earliestDeadline)} and ${String(latestDeadline)} (chain time ${String(now)})`,
      'createCampaign',
      context,
    )
  }
}

interface RegistrationResult {
  registered: boolean
  registerError?: SdkError
  registerTxIds?: string[]
  skipped?: true
}

async function registerCreatedCampaign(appId: bigint, session: WalletSession, registryAppId: bigint): Promise<RegistrationResult> {
  if (registryAppId === 0n) {
    logWriteSkipped('registerCampaign', appId, 'no-registry')
    return { registered: true, skipped: true }
  }
  const started = Date.now()
  try {
    const registerResult = await classifySubmission('registerCampaign', () => sendRegister(appId, session), appId)
    const confirmation = writeConfirmation(registerResult)
    logWriteConfirmed('registerCampaign', appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
    return { registered: true, registerTxIds: confirmation.txIds }
  } catch (error) {
    const classified = classifyChainError(error, { operation: 'registerCampaign', appId })
    if (isAlreadyRegisteredError(classified)) {
      logWriteSkipped('registerCampaign', appId, 'already-registered', {
        message: classified.message,
        ...(classified.txId === undefined ? {} : { txId: classified.txId }),
      })
      return { registered: true, skipped: true }
    }
    logSdkFailure('registerCampaign', classified)
    return { registered: false, registerError: classified }
  }
}

/**
 * Deploy a new campaign: create, then register with the Registry; nothing is funded. When registration fails the campaign still exists with `registered: false`, and `registerCampaign` retries it.
 *
 * @param session Wallet session holding the signer and address.
 * @param title Short campaign title (stored on-chain).
 * @param metadataUri URI of the off-chain campaign metadata.
 * @param goalMicroAlgos Funding target in microAlgos.
 * @param deadlineSeconds Deadline as a UNIX timestamp (seconds).
 * @returns The new app id, escrow address, and whether registration completed.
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
  const minFee = await minimumFee(algorand)
  sdkLogger().debug('campaign.create.requested', { ...createContext, minFee: minFee.toString(), extraFee: '0' })
  const sendResult = await submitWithClassification(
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
  const confirmation = writeConfirmation(sendResult.result)
  logWriteConfirmed('createCampaign', appId, confirmation, { sender: session.address, durationMs: createDurationMs }, { appAddress })
  const { registered, registerError, registerTxIds } = await registerCreatedCampaign(appId, session, registryAppId)

  // Best-effort: both writes are confirmed; the next read retries if the indexer is briefly behind.
  await waitForIndexerCatchUpBestEffort()
  sdkLogger().info('campaign.create.completed', {
    appId: appId.toString(),
    appAddress,
    ...createContext,
    registered,
    createTxIds: confirmation.txIds,
    ...(registerTxIds === undefined ? {} : { registerTxIds }),
    durationMs: Date.now() - operationStarted,
  })

  return {
    ...confirmation,
    appId,
    appAddress,
    registered,
    ...(registerError === undefined ? {} : { registerError }),
    ...(registerTxIds === undefined ? {} : { registerTxIds }),
  }
}
