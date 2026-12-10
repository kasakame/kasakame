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
}

/** A resolved read address and its wallet name, empty unless it came from the stored wallet session. */
export interface ResolvedAddress {
  address: string
  walletName: string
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
 * Read a campaign's derived status from the indexer and the chain clock.
 *
 * @param appId Campaign application id.
 * @param network The active network for the error message.
 * @returns The derived campaign status.
 */
export async function fetchCampaignStatus(appId: bigint, network: string): Promise<CampaignStatus> {
  return campaignStatus(await campaignHeader(appId, network), await fetchChainTimestamp())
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
  const session = await whoami()
  return session === undefined ? undefined : { address: session.address, walletName: session.walletName }
}

/**
 * Resolve the address a read should inspect.
 *
 * @param options Parsed CLI options.
 * @returns The address to read.
 */
export async function readAddress(options: CliOptions): Promise<string> {
  const resolved = await resolveAddress(options)
  if (resolved === undefined) {
    throw new Error('No active wallet session. Run `kasakame login` first, or pass --address')
  }
  return resolved.address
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
  entries.sort((a, b) => Number(a.header.id - b.header.id))
  return { entries, failedCount }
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
