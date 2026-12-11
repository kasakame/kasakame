import type { CampaignHeader, CampaignStatus } from '@kasakame/sdk'
import { SdkError, campaignStatus, fetchCampaignHeader, fetchCampaignIds, fetchChainTimestamp } from '@kasakame/sdk'
import { isValidAddress } from 'algosdk'
import { mnemonicAddress } from '../../auth/mnemonic/index.js'
import { whoami } from '../../auth/wallet/index.js'
import { logCli } from '../../log.js'
import type { CliOptions } from '../../options.js'

export interface CampaignEntry {
  header: CampaignHeader
  status: CampaignStatus
}

/** Discovered campaign entries alongside the number of non-lookup read failures. */
export interface CampaignList {
  entries: CampaignEntry[]
  failedCount: number
  /** Chain timestamp used to derive the statuses. */
  nowSeconds: bigint
}

/** A resolved read address and its wallet name, empty unless it came from the stored wallet session. */
export interface ResolvedAddress {
  address: string
  walletName: string
}

/** The address a read should inspect and whether its signer can act on the results. */
export interface ReadAddress {
  address: string
  actionable: boolean
}

function isNotFound(error: unknown): boolean {
  return error instanceof SdkError && error.type === 'lookup'
}

/**
 * Read the app id a write command requires.
 *
 * @param options Parsed CLI options.
 * @param command The command name for the error message.
 * @returns The campaign app id.
 */
export function requireAppId(options: CliOptions, command: string): bigint {
  const { appId } = options
  if (appId === undefined) {
    throw new Error(`${command} requires exactly one app id`)
  }
  return appId
}

/**
 * Fetch a campaign header, mapping an unknown app to a lookup error.
 *
 * @param appId Campaign application id.
 * @param network The active network for the error message.
 * @returns The campaign header.
 */
export async function campaignHeader(appId: bigint, network: string): Promise<CampaignHeader> {
  try {
    return await fetchCampaignHeader(appId)
  } catch (error) {
    if (!isNotFound(error)) throw error
    throw new Error(`Campaign ${appId.toString()} not found on ${network}`, { cause: error })
  }
}

/**
 * Resolve the address a command reads: an explicit `--address` for inspection, the mnemonic's address, or the stored wallet's address.
 *
 * @param options Parsed CLI options.
 * @param inspect When true, return a validated `--address` without touching a signer.
 * @returns The address and wallet name (empty unless it came from the stored session), or undefined when no wallet session is stored.
 */
export async function resolveAddress(options: CliOptions, inspect = true): Promise<ResolvedAddress | undefined> {
  if (inspect && options.address !== undefined) {
    if (!isValidAddress(options.address)) {
      throw new Error(`Invalid address: ${options.address}`)
    }
    return { address: options.address, walletName: '' }
  }
  if (options.signer === 'mnemonic') {
    return { address: await mnemonicAddress(options.mnemonicFile, undefined, options.address), walletName: '' }
  }
  const session = whoami()
  return session === undefined ? undefined : { address: session.address, walletName: session.walletName }
}

function hasMnemonic(options: CliOptions): boolean {
  return options.mnemonicFile !== undefined || Boolean(process.env.KASAKAME_MNEMONIC?.trim())
}

/**
 * Resolve the address a read should inspect and whether its signer can act.
 *
 * @param options Parsed CLI options.
 * @returns The address to read and whether it came from an actionable signer.
 */
export async function readAddress(options: CliOptions): Promise<ReadAddress> {
  const actionable = options.address === undefined || (options.signer === 'mnemonic' && hasMnemonic(options))
  const resolved = await resolveAddress(options, !actionable)
  if (resolved === undefined) {
    throw new Error('No active wallet session. Run `kasakame login` first, or pass --address')
  }
  return { address: resolved.address, actionable }
}

/** A campaign's header, derived status, and the chain timestamp used to derive it. */
export interface CampaignRead {
  header: CampaignHeader
  status: CampaignStatus
  nowSeconds: bigint
}

/**
 * Read a campaign's header, derived status, and the chain timestamp used to derive it.
 *
 * @param appId Campaign application id.
 * @param network The active network for the error message.
 * @returns The campaign read.
 */
export async function readCampaign(appId: bigint, network: string): Promise<CampaignRead> {
  const header = await campaignHeader(appId, network)
  const nowSeconds = await fetchChainTimestamp()
  return { header, status: campaignStatus(header, nowSeconds), nowSeconds }
}

/**
 * List every readable campaign with its derived status, sorted by app id, keeping partial results when some reads fail.
 *
 * @returns Readable campaign entries and the count of failed non-lookup reads.
 */
export async function listCampaignEntries(): Promise<CampaignList> {
  const nowSeconds = await fetchChainTimestamp()
  const entries: CampaignEntry[] = []
  let failedCount = 0
  let firstFailure: Error | undefined
  for (const appId of await fetchCampaignIds()) {
    try {
      const header = await fetchCampaignHeader(appId)
      entries.push({ header, status: campaignStatus(header, nowSeconds) })
    } catch (error) {
      if (isNotFound(error)) {
        logCli('debug', 'campaign.lookup.skipped', { appId: appId.toString() })
        continue
      }
      failedCount += 1
      firstFailure ??= error instanceof Error ? error : new Error(String(error))
      logCli('warn', 'campaign.read.failed', { appId: appId.toString(), error })
    }
  }
  if (entries.length === 0 && firstFailure !== undefined) throw firstFailure
  // Campaign ids come from a Set, so the comparator never sees equal ids.
  entries.sort((a, b) => (a.header.id < b.header.id ? -1 : 1))
  return { entries, failedCount, nowSeconds }
}

/**
 * Print a short note when one or more campaigns could not be read while building a listing.
 *
 * @param failedCount Number of campaigns that failed to read.
 */
export function printSkippedCampaignsNote(failedCount: number): void {
  if (failedCount === 0) return
  const noun = failedCount === 1 ? 'campaign' : 'campaigns'
  console.log(`Note: ${String(failedCount)} ${noun} could not be read from the indexer; results may be incomplete.`)
}
