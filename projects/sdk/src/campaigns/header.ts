import type algosdk from 'algosdk'
import { eachPage } from '../chain/pages.js'
import { read, startRead, withIndexerRotation } from '../chain/reads.js'
import { SELECTOR_CAMPAIGN_CLAIM, SELECTOR_VAULT_NOTIFY_DELETE, SELECTOR_VAULT_PAY_CLAIM, selectorOf } from '../chain/selectors.js'
import { VAULT_BOX_STATUS, fetchVaultBoxOrUndefined } from '../chain/vault.js'
import { LOOKUP_CODES } from '../codes.js'
import { lookupError } from '../errors.js'
import { EVENTS } from '../events.js'
import { FETCH_CAMPAIGN_HEADER } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import { logEvent } from '../runtime/log.js'
import { readCampaignApplication } from './application.js'
import type { CampaignApplication } from './decode.js'
import { campaignStatusFromRaw, decodeCreateArgs, decodeGlobalState, optionalHardCap, optionalStartsAt } from './decode.js'
import type { CampaignHeader } from './view.js'

function vaultStatus(status: number): CampaignHeader['status'] {
  if (status === VAULT_BOX_STATUS.open) return 'open'
  if (status === VAULT_BOX_STATUS.failed) return 'failed'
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
 * Find the first transaction matching a predicate in a bounded indexer search, following pages until found or history ends.
 *
 * @param buildQuery Bounded search builder without paging.
 * @param matches Transaction predicate.
 * @returns The first matching transaction, or undefined.
 */
function findTransaction(
  buildQuery: (indexer: algosdk.Indexer) => ReturnType<algosdk.Indexer['searchForTransactions']>,
  matches: (transaction: algosdk.indexerModels.Transaction) => boolean,
): Promise<algosdk.indexerModels.Transaction | undefined> {
  return withIndexerRotation(async () => {
    const { indexer } = getSdkConfig().algorand.client
    let match: algosdk.indexerModels.Transaction | undefined
    await eachPage(
      async (nextToken) => {
        let query = buildQuery(indexer).limit(INDEXER_PAGE_LIMIT)
        if (nextToken !== undefined) query = query.nextToken(nextToken)
        const response = await query.do()
        return { items: response.transactions, nextToken: response.nextToken }
      },
      (transactions) => {
        match = transactions.find(matches)
        return match === undefined
      },
    )
    return match
  })
}

/**
 * Find a campaign's claim call by scanning history between the deadline and deletion, following indexer pages until it is found or history ends.
 *
 * @param application Deleted campaign application.
 * @param deadlineSeconds Decoded campaign deadline.
 * @param deletedAtRound Round at which the campaign was deleted.
 * @returns The claim transaction, or undefined when history has none.
 */
function claimCallFromHistory(
  application: CampaignApplication,
  deadlineSeconds: bigint,
  deletedAtRound: bigint,
): Promise<algosdk.indexerModels.Transaction | undefined> {
  return findTransaction(
    (indexer) =>
      indexer
        .searchForTransactions()
        .applicationID(application.id)
        .afterTime(new Date(Number(deadlineSeconds - 1n) * MILLIS_PER_SECOND))
        .maxRound(deletedAtRound),
    (transaction) => hasSelector(transaction, SELECTOR_CAMPAIGN_CLAIM, application.id),
  )
}

/**
 * Recover a claimed campaign's total from the transactions that deleted it; undefined when it was not claimed or history is missing.
 *
 * @param application Deleted campaign application.
 * @param deadlineSeconds Decoded campaign deadline, or 0 when the creation args are unavailable.
 * @returns The claim payout, or undefined when the delete transaction does not prove a claim.
 */
async function claimedFromHistory(application: CampaignApplication, deadlineSeconds: bigint): Promise<bigint | undefined> {
  const config = getSdkConfig()
  const { deletedAtRound } = application
  if (deletedAtRound === undefined) return undefined
  const deleteCall = await findTransaction(
    (indexer) => indexer.searchForTransactions().applicationID(application.id).minRound(deletedAtRound).maxRound(deletedAtRound),
    (transaction) =>
      transaction.applicationTransaction?.applicationId === application.id && transaction.applicationTransaction.onCompletion === 'delete',
  )
  if (deleteCall === undefined || innerCall(deleteCall, SELECTOR_VAULT_NOTIFY_DELETE, config.vaultAppId) === undefined) return undefined
  // Without a decoded deadline the search would start at genesis; the claimed fact alone is enough then.
  if (deadlineSeconds <= 0n) return 0n
  const claimCall = await claimCallFromHistory(application, deadlineSeconds, deletedAtRound)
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
 * @param application Application.
 * @returns The decoded fields.
 */
function liveFields(application: CampaignApplication): HeaderFields {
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
 * @param application Deleted application.
 * @param creator Campaign creator address, used as the creation sender.
 * @returns The recovered fields.
 */
async function deletedFields(application: CampaignApplication, creator: string): Promise<HeaderFields> {
  const { createdAtRound } = application
  const creation =
    createdAtRound === undefined || creator === ''
      ? undefined
      : await findTransaction(
          (indexer) =>
            indexer.searchForTransactions().address(creator).addressRole('sender').minRound(createdAtRound).maxRound(createdAtRound),
          (tx) => tx.createdApplicationIndex === application.id,
        )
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
  // A deleted campaign with no vault box and no claim history can never be open; default to failed.
  logEvent(EVENTS.campaignRecovered, {
    appId: application.id.toString(),
    source: 'fallback',
    status: 'failed',
    raisedMicroAlgos: '0',
  })
  return { ...fields, raisedMicroAlgos: 0n, status: 'failed' }
}

/**
 * Build a campaign header from an algod or indexer application: global state for live campaigns; creation history, the vault box, and the claim history for deleted ones.
 *
 * @param application Application, live or deleted.
 * @returns The campaign header.
 */
export async function headerFromApplication(application: CampaignApplication): Promise<CampaignHeader> {
  const deleted = application.deleted === true
  const creator = creatorString(application.params?.creator)
  const fields = deleted ? await deletedFields(application, creator) : liveFields(application)
  return { id: application.id, creator, deleted, ...fields }
}

/** A header read, or the expected lookup outcome that replaced it. */
type HeaderLookup = { header: CampaignHeader } | { missing: 'not-indexed' }

/**
 * Fetch a campaign's header: creation metadata and live state. Live reads use algod first with indexer fallback; deleted campaigns recover from round-scoped history, the vault box, and claim history.
 *
 * @param appId Campaign application id.
 * @returns The campaign header.
 * @throws {SdkError} With `type: 'lookup'` and code `campaign-not-found` or `campaign-not-indexed` when the app is absent.
 */
export async function fetchCampaignHeader(appId: bigint): Promise<CampaignHeader> {
  const readLog = startRead(FETCH_CAMPAIGN_HEADER, { appId })
  const lookup = await read(
    { operation: FETCH_CAMPAIGN_HEADER, appId, skip: LOOKUP_CODES.campaignNotFound, source: 'algod' },
    async (): Promise<HeaderLookup> => {
      const application = await readCampaignApplication(appId)
      if (application === undefined) {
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
