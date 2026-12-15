import { VAULT_BOX_STATUS_FAILED_HEX, VAULT_BOX_STATUS_OPEN_HEX } from '@kasakame/constants'
import type algosdk from 'algosdk'
import { eachPage } from '../chain/pages.js'
import { read, startRead } from '../chain/reads.js'
import { SELECTOR_CAMPAIGN_CLAIM, SELECTOR_VAULT_NOTIFY_DELETE, SELECTOR_VAULT_PAY_CLAIM, selectorOf } from '../chain/selectors.js'
import { fetchVaultBoxOrUndefined } from '../chain/vault.js'
import { LOOKUP_CODES } from '../codes.js'
import { lookupError } from '../errors.js'
import { EVENTS } from '../events.js'
import { FETCH_CAMPAIGN_HEADER } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import { logEvent } from '../runtime/log.js'
import { campaignStatusFromRaw, decodeCreateArgs, decodeGlobalState, optionalHardCap, optionalStartsAt } from './decode.js'
import type { CampaignHeader } from './view.js'

const VAULT_BOX_STATUS_OPEN = Number.parseInt(VAULT_BOX_STATUS_OPEN_HEX, 16)
const VAULT_BOX_STATUS_FAILED = Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16)

function vaultStatus(status: number): CampaignHeader['status'] {
  if (status === VAULT_BOX_STATUS_OPEN) return 'open'
  if (status === VAULT_BOX_STATUS_FAILED) return 'failed'
  return 'claimed'
}

function creatorString(rawCreator: string | algosdk.Address | undefined): string {
  if (rawCreator === undefined) return ''
  return typeof rawCreator === 'string' ? rawCreator : rawCreator.toString()
}

// Indexer page sizes and minimum create-arg count (selector + 5 legacy args; startsAt and hardCap are optional).
const INDEXER_PAGE_LIMIT = 1000
const MIN_CREATE_ARGS = 6
const MILLIS_PER_SECOND = 1000

/**
 * Whether an indexer transaction's first app arg carries the given ARC-4 selector and targets the given app.
 *
 * @param transaction Indexer transaction.
 * @param selector ARC-4 selector hex.
 * @param appId App the call must target.
 * @returns True when the call targets `appId` and its first argument starts with the selector.
 */
function hasSelector(transaction: algosdk.indexerModels.Transaction, selector: string, appId: bigint): boolean {
  const appCall = transaction.applicationTransaction
  return appCall?.applicationId === appId && selectorOf(appCall.applicationArgs) === selector
}

/**
 * Find a transaction's inner app call carrying a selector.
 *
 * @param transaction Parent transaction.
 * @param selector ARC-4 selector hex.
 * @param appId App the inner call must target.
 * @returns The matching inner transaction, or undefined.
 */
function innerCall(
  transaction: algosdk.indexerModels.Transaction,
  selector: string,
  appId: bigint,
): algosdk.indexerModels.Transaction | undefined {
  return transaction.innerTxns?.find((inner) => hasSelector(inner, selector, appId))
}

/**
 * Find a campaign's claim call by scanning history between the deadline and deletion, following indexer pages until it is found or history ends.
 *
 * @param indexer Indexer client.
 * @param application Deleted campaign application.
 * @param deadlineSeconds Decoded campaign deadline.
 * @param deletedAtRound Round at which the campaign was deleted.
 * @returns The claim transaction, or undefined when history has none.
 */
async function claimCallFromHistory(
  indexer: algosdk.Indexer,
  application: algosdk.indexerModels.Application,
  deadlineSeconds: bigint,
  deletedAtRound: bigint,
): Promise<algosdk.indexerModels.Transaction | undefined> {
  let claimCall: algosdk.indexerModels.Transaction | undefined
  await eachPage(
    async (nextToken) => {
      let query = indexer
        .searchForTransactions()
        .applicationID(application.id)
        .afterTime(new Date(Number(deadlineSeconds - 1n) * MILLIS_PER_SECOND))
        .maxRound(deletedAtRound)
        .limit(INDEXER_PAGE_LIMIT)
      if (nextToken !== undefined) query = query.nextToken(nextToken)
      const response = await query.do()
      return { items: response.transactions, nextToken: response.nextToken }
    },
    (transactions) => {
      // The search also returns calls that only reference the campaign as a foreign app.
      claimCall = transactions.find((transaction) => hasSelector(transaction, SELECTOR_CAMPAIGN_CLAIM, application.id))
      return claimCall === undefined
    },
  )
  return claimCall
}

/**
 * Recover a claimed campaign's total from the transactions that deleted it; undefined when it was not claimed or history is missing.
 *
 * @param application Deleted campaign application.
 * @param deadlineSeconds Decoded campaign deadline, or 0 when the creation args are unavailable.
 * @returns The claim payout, or undefined when the delete transaction does not prove a claim.
 */
async function claimedFromHistory(application: algosdk.indexerModels.Application, deadlineSeconds: bigint): Promise<bigint | undefined> {
  const config = getSdkConfig()
  const { indexer } = config.algorand.client
  const { deletedAtRound } = application
  if (deletedAtRound === undefined) return undefined
  const block = await indexer.lookupBlock(deletedAtRound).do()
  const deleteCall = (block.transactions ?? []).find(
    (transaction) =>
      transaction.applicationTransaction?.applicationId === application.id && transaction.applicationTransaction.onCompletion === 'delete',
  )
  if (deleteCall === undefined || innerCall(deleteCall, SELECTOR_VAULT_NOTIFY_DELETE, config.vaultAppId) === undefined) return undefined
  // Without a decoded deadline the search would start at genesis; the claimed fact alone is enough then.
  if (deadlineSeconds <= 0n) return 0n
  const claimCall = await claimCallFromHistory(indexer, application, deadlineSeconds, deletedAtRound)
  const payClaim = claimCall === undefined ? undefined : innerCall(claimCall, SELECTOR_VAULT_PAY_CLAIM, config.vaultAppId)
  const payment = payClaim?.innerTxns?.find((inner) => inner.paymentTransaction !== undefined)
  const amount = payment?.paymentTransaction?.amount
  return amount ?? 0n
}

/** Header fields recovered from chain state or history. */
type HeaderFields = Omit<CampaignHeader, 'id' | 'creator' | 'deleted'>

/**
 * Header fields from a live campaign's global state.
 *
 * @param application Indexer application.
 * @returns The decoded fields.
 */
function liveFields(application: algosdk.indexerModels.Application): HeaderFields {
  const state = decodeGlobalState(application)
  const fields: HeaderFields = {
    title: state.title ?? '',
    metadataUri: state.metadataUri ?? '',
    goalMicroAlgos: state.goal ?? 0n,
    deadlineSeconds: state.deadline ?? 0n,
    ...optionalStartsAt(state.startsAt),
    ...optionalHardCap(state.hardCap),
    raisedMicroAlgos: state.raised ?? 0n,
    status: campaignStatusFromRaw(state.status, application.id),
  }
  if (state.n !== undefined) fields.n = state.n
  return fields
}

/**
 * Creation fields from a deleted campaign's create arguments.
 *
 * @param args The create call's application args, including the selector.
 * @returns The decoded fields, or zero/empty values when the args are missing.
 */
function creationFields(
  args: Uint8Array[] | undefined,
): Pick<HeaderFields, 'title' | 'metadataUri' | 'goalMicroAlgos' | 'deadlineSeconds' | 'startsAtSeconds' | 'hardCapMicroAlgos'> {
  if (args === undefined || args.length < MIN_CREATE_ARGS) {
    return { title: '', metadataUri: '', goalMicroAlgos: 0n, deadlineSeconds: 0n }
  }
  const { title, metadataUri, goal, deadline, startsAt, hardCap } = decodeCreateArgs(args.slice(1))
  return {
    title,
    metadataUri,
    goalMicroAlgos: goal,
    deadlineSeconds: deadline,
    ...optionalStartsAt(startsAt),
    ...optionalHardCap(hardCap),
  }
}

/**
 * Header fields from a deleted campaign's creation history, vault box, and claim history.
 *
 * @param application Deleted indexer application.
 * @param indexer Indexer client.
 * @returns The recovered fields.
 */
async function deletedFields(application: algosdk.indexerModels.Application, indexer: algosdk.Indexer): Promise<HeaderFields> {
  const { createdAtRound } = application
  const creation =
    createdAtRound === undefined
      ? undefined
      : (await indexer.lookupBlock(createdAtRound).do()).transactions?.find((tx) => tx.createdApplicationIndex === application.id)
  const fields = creationFields(creation?.applicationTransaction?.applicationArgs)
  const box = await fetchVaultBoxOrUndefined(application.id)
  if (box !== undefined) {
    const status = vaultStatus(box.status)
    const raisedMicroAlgos = box.paidIn - box.paidOut
    logEvent(EVENTS.campaignRecovered, {
      appId: application.id.toString(),
      source: 'vault-box',
      status,
      raisedMicroAlgos: raisedMicroAlgos.toString(),
    })
    return { ...fields, raisedMicroAlgos, status }
  }
  const claimedPayout = await claimedFromHistory(application, fields.deadlineSeconds)
  if (claimedPayout !== undefined) {
    logEvent(EVENTS.campaignRecovered, {
      appId: application.id.toString(),
      source: 'claim-history',
      status: 'claimed',
      raisedMicroAlgos: claimedPayout.toString(),
    })
    return { ...fields, raisedMicroAlgos: claimedPayout, status: 'claimed' }
  }
  // Without creation args the goal/raised comparison can only report success, so default to failed when no claim exists.
  const status = fields.goalMicroAlgos === 0n ? 'failed' : 'open'
  logEvent(EVENTS.campaignRecovered, {
    appId: application.id.toString(),
    source: 'fallback',
    status,
    raisedMicroAlgos: '0',
  })
  return { ...fields, raisedMicroAlgos: 0n, status }
}

/**
 * Build a campaign header from an indexer application: global state for live campaigns; creation history, the vault box, and the claim history for deleted ones.
 *
 * @param application Indexer application, live or deleted.
 * @returns The campaign header.
 */
export async function headerFromApplication(application: algosdk.indexerModels.Application): Promise<CampaignHeader> {
  const deleted = application.deleted === true
  const rawCreator = application.params.creator
  /* v8 ignore next - the indexer always returns a creator string; the Address-object branch is defensive */
  const creator = creatorString(rawCreator)
  const fields = deleted ? await deletedFields(application, getSdkConfig().algorand.client.indexer) : liveFields(application)
  return { id: application.id, creator, deleted, ...fields }
}

/** A header read, or the expected lookup outcome that replaced it. */
type HeaderLookup = { header: CampaignHeader } | { missing: 'not-indexed' }

/**
 * Fetch a campaign's header: the immutable creation metadata plus its live total and raw status (deleted campaigns are recovered from history).
 *
 * @param appId Campaign application id.
 * @returns The campaign header.
 * @throws {SdkError} With `type: 'lookup'` and code `campaign-not-found` or `campaign-not-indexed` when the app is absent.
 */
export async function fetchCampaignHeader(appId: bigint): Promise<CampaignHeader> {
  const readLog = startRead(FETCH_CAMPAIGN_HEADER, { appId })
  const lookup = await read(
    { operation: FETCH_CAMPAIGN_HEADER, appId, skip: LOOKUP_CODES.campaignNotFound },
    async (): Promise<HeaderLookup> => {
      const response = await getSdkConfig().algorand.client.indexer.lookupApplications(appId).includeAll(true).do()
      const { application } = response
      if (!application) {
        readLog.skip(LOOKUP_CODES.campaignNotIndexed)
        return { missing: 'not-indexed' }
      }
      return { header: await headerFromApplication(application) }
    },
  )
  if (lookup === undefined) throw lookupError(FETCH_CAMPAIGN_HEADER, LOOKUP_CODES.campaignNotFound, appId)
  if ('missing' in lookup) throw lookupError(FETCH_CAMPAIGN_HEADER, LOOKUP_CODES.campaignNotIndexed, appId)
  const { header } = lookup
  readLog.success({
    deleted: header.deleted,
    status: header.status,
  })
  return header
}
