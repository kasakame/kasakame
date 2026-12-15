import type { WalletSession } from '../chain/clients.js'
import { CampaignFactory } from '../chain/clients.js'
import { logFailure } from '../chain/failure-log.js'
import { waitForIndexerCatchUpBestEffort } from '../chain/indexer.js'
import { verifyDeployment } from '../chain/verify.js'
import { CONTRACT_CODES } from '../codes.js'
import type { SdkError } from '../errors.js'
import { EVENTS } from '../events.js'
import { CREATE_CAMPAIGN, REGISTER_CAMPAIGN } from '../operations.js'
import { logEvent } from '../runtime/log.js'
import type { SkippedResult, WriteConfirmation } from './confirmation.js'
import { REGISTRATION_SKIP_REASONS, confirmationFromResult } from './confirmation.js'
import { sendRegistration } from './register.js'
import { prepareWrite, send, submit } from './submit.js'
import { logWriteConfirmed, logWriteSkipped } from './write-log.js'

/** Outcome of the registration step that follows a successful create. */
export type CampaignRegistrationResult = { ok: true; txIds: string[] } | ({ ok: true } & SkippedResult) | { ok: false; error: SdkError }

/** Optional creation parameters for {@link createCampaign}. */
export interface CreateCampaignOptions {
  /** Optional start time as a UNIX timestamp (seconds); 0n (or omitted) opens immediately. */
  startsAtSeconds?: bigint
  /** Optional funding cap in microAlgos; 0n (or omitted) leaves the campaign uncapped. */
  hardCapMicroAlgos?: bigint
}

/** Result of `createCampaign`: the campaign exists, and `registration` records the separate Registry step. */
export interface CreateCampaignResult extends WriteConfirmation {
  appId: bigint
  appAddress: string
  registration: CampaignRegistrationResult
}

async function registerCreatedCampaign(appId: bigint, session: WalletSession, registryAppId: bigint): Promise<CampaignRegistrationResult> {
  if (registryAppId === 0n) {
    logWriteSkipped(REGISTER_CAMPAIGN, appId, REGISTRATION_SKIP_REASONS.noRegistry)
    return { ok: true, skipped: true, reason: REGISTRATION_SKIP_REASONS.noRegistry }
  }
  const started = Date.now()
  const outcome = await send(REGISTER_CAMPAIGN, () => sendRegistration(appId, session), appId)
  if ('error' in outcome) {
    const classified = outcome.error
    if (classified.code === CONTRACT_CODES.campaignAlreadyRegistered) {
      logWriteSkipped(REGISTER_CAMPAIGN, appId, REGISTRATION_SKIP_REASONS.alreadyRegistered, {
        message: classified.message,
        ...(classified.txId === undefined ? {} : { txId: classified.txId }),
      })
      return { ok: true, skipped: true, reason: REGISTRATION_SKIP_REASONS.alreadyRegistered }
    }
    logFailure(REGISTER_CAMPAIGN, classified)
    return { ok: false, error: classified }
  }
  const confirmation = confirmationFromResult(outcome.value)
  logWriteConfirmed(REGISTER_CAMPAIGN, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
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
 * @param options Optional creation settings (e.g. scheduled start time, funding hard cap).
 * @returns The new app id, escrow address, and the nested registration result.
 */
// eslint-disable-next-line max-params -- optional options keeps the 5-arg createCampaign signature backwards compatible.
export async function createCampaign(
  session: WalletSession,
  title: string,
  metadataUri: string,
  goalMicroAlgos: bigint,
  deadlineSeconds: bigint,
  options: CreateCampaignOptions = {},
): Promise<CreateCampaignResult> {
  const startsAtSeconds = options.startsAtSeconds ?? 0n
  const hardCapMicroAlgos = options.hardCapMicroAlgos ?? 0n
  const operationStarted = Date.now()
  const createContext = {
    creator: session.address,
    title,
    goalMicroAlgos: goalMicroAlgos.toString(),
    deadlineSeconds: deadlineSeconds.toString(),
    ...(startsAtSeconds === 0n ? {} : { startsAtSeconds: startsAtSeconds.toString() }),
    ...(hardCapMicroAlgos === 0n ? {} : { hardCapMicroAlgos: hardCapMicroAlgos.toString() }),
    metadataUri,
  }
  const titleBytes = new TextEncoder().encode(title)
  const metadataUriBytes = new TextEncoder().encode(metadataUri)
  const started = Date.now()
  const { config, minFee } = await prepareWrite(CREATE_CAMPAIGN, undefined, createContext)
  await verifyDeployment()
  const { algorand, registryAppId, vaultAppId } = config
  const campaignFactory = new CampaignFactory({
    algorand,
    defaultSender: session.address,
    defaultSigner: session.signer,
  })

  logEvent(CREATE_CAMPAIGN.events.request, { ...createContext, minFee: minFee.toString(), extraFee: '0' })
  const sendResult = await submit(
    CREATE_CAMPAIGN,
    () =>
      campaignFactory.send.create.create({
        args: {
          vault: vaultAppId,
          title: titleBytes,
          metadataUri: metadataUriBytes,
          goal: goalMicroAlgos,
          deadline: deadlineSeconds,
          startsAt: startsAtSeconds,
          hardCap: hardCapMicroAlgos,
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
  logWriteConfirmed(CREATE_CAMPAIGN, appId, confirmation, { sender: session.address, durationMs: createDurationMs }, { appAddress })
  const registration = await registerCreatedCampaign(appId, session, registryAppId)

  // Best-effort: both writes are confirmed; the next read retries if the indexer is briefly behind.
  await waitForIndexerCatchUpBestEffort()
  logEvent(EVENTS.campaignCreateCompleted, {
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
