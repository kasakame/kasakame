import {
  MAX_CAMPAIGN_DURATION_SECONDS,
  MAX_GOAL_MICRO_ALGOS,
  MAX_METADATA_URI_BYTES,
  MAX_TITLE_BYTES,
  MIN_CAMPAIGN_DURATION_SECONDS,
  MIN_GOAL_MICRO_ALGOS,
  SECONDS_PER_DAY,
} from '@kasakame/constants'
import { classifyError } from '@kasakame/sdk'
import { fetchAccountBalance, fetchChainTimestamp } from '../../../lib/algorand'
import { adaptSignData, adaptSignTransaction, backendUrl, uploadCover, uploadMetadata } from '../../../lib/backend'
import { errorMessage } from '../../../lib/errors'
import { formatAlgo, parseAlgoToMicroAlgos } from '../../../lib/format'
import { logError } from '../../../lib/log'
import { appIdFromEnv } from '../../../utils/network/getAlgoClientConfigs'

// Keep in sync with Campaign.MIN_DURATION_SECONDS and MAX_DURATION_SECONDS.
export const MIN_DURATION_DAYS = MIN_CAMPAIGN_DURATION_SECONDS / SECONDS_PER_DAY
export const MAX_DURATION_DAYS = MAX_CAMPAIGN_DURATION_SECONDS / SECONDS_PER_DAY
export const DEFAULT_DURATION_DAYS = 30
// The create transaction lands in a later block, so keep a margin over the 24-hour minimum.
export const DEADLINE_BUFFER_SECONDS = 300
const MILLIS_PER_SECOND = 1000
// Matches the backend metadata cap (projects/backend/src/uploads/routes.ts).
const MAX_DESCRIPTION_CHARS = 2_000
// Creating locks 589,900 µA (app MBR + Registry deposit) and spends fees; round up for one pre-check.
const CREATE_MIN_BALANCE_MICRO_ALGOS = 600_000n

export interface ValidatedCreate {
  goalMicroAlgos: bigint
  chosenDeadline: bigint
}

export interface CreateFailure {
  message: string
  /** True when the wallet bridge is dead and should be disconnected. */
  disconnect: boolean
}

export interface UploadInput {
  address: string
  chainId: string | undefined
  signData: Parameters<typeof adaptSignData>[0]
  signTransactions: Parameters<typeof adaptSignTransaction>[0]
  title: string
  description: string
  category: string
  file: File
}

interface ValidationError {
  message: string
}

/**
 * Parse a `datetime-local` value as a local date and time.
 *
 * @param value The input value.
 * @returns UNIX seconds, or undefined when the value is empty or invalid.
 */
export function parseDeadline(value: string): bigint | undefined {
  if (value === '') return undefined
  const milliseconds = new Date(value).getTime()
  if (!Number.isFinite(milliseconds)) return undefined
  return BigInt(Math.floor(milliseconds / MILLIS_PER_SECOND))
}

/**
 * Check every pre-submit rule: deployments, input bounds, wallet balance, and deadline.
 *
 * @param input Form values and the creator address.
 * @param input.title Campaign title, trimmed before the byte check.
 * @param input.description Off-chain description.
 * @param input.goal Goal in ALGO text.
 * @param input.deadline Deadline input value.
 * @param input.address Creator address.
 * @returns The transaction inputs, or the first user-facing failure.
 */
export async function validateCreate(input: {
  title: string
  description: string
  goal: string
  deadline: string
  address: string
}): Promise<ValidatedCreate | ValidationError> {
  // Creating without both deployments produces an unregistered campaign that rejects pledges.
  if (appIdFromEnv('VITE_REGISTRY_APP_ID') === 0n || appIdFromEnv('VITE_VAULT_APP_ID') === 0n) {
    return { message: 'Creating a campaign needs VITE_REGISTRY_APP_ID and VITE_VAULT_APP_ID set. Configure both and reload.' }
  }
  if (new TextEncoder().encode(input.title.trim()).length > MAX_TITLE_BYTES) {
    return { message: `Title must be ${String(MAX_TITLE_BYTES)} bytes or fewer.` }
  }
  if (input.description.trim().length > MAX_DESCRIPTION_CHARS) {
    return { message: `Description must be ${String(MAX_DESCRIPTION_CHARS)} characters or fewer.` }
  }
  let goalMicroAlgos: bigint
  try {
    goalMicroAlgos = parseAlgoToMicroAlgos(input.goal)
  } catch {
    return { message: 'Enter a valid goal in ALGO with up to 6 decimals.' }
  }
  if (goalMicroAlgos < MIN_GOAL_MICRO_ALGOS) {
    return { message: `Goal must be at least ${formatAlgo(MIN_GOAL_MICRO_ALGOS)} ALGO.` }
  }
  if (goalMicroAlgos > MAX_GOAL_MICRO_ALGOS) return { message: 'Goal must be 10 billion ALGO or less.' }
  if ((await fetchAccountBalance(input.address)) < CREATE_MIN_BALANCE_MICRO_ALGOS) {
    return {
      message: `Creating a campaign locks about 0.59 ALGO plus network fees. Add ALGO to your wallet so it holds at least ${formatAlgo(CREATE_MIN_BALANCE_MICRO_ALGOS)} ALGO.`,
    }
  }
  const now = await fetchChainTimestamp()
  const chosenDeadline = parseDeadline(input.deadline) ?? now + BigInt(DEFAULT_DURATION_DAYS * SECONDS_PER_DAY)
  const earliestDeadline = now + BigInt(MIN_DURATION_DAYS * SECONDS_PER_DAY + DEADLINE_BUFFER_SECONDS)
  const latestDeadline = now + BigInt(MAX_DURATION_DAYS * SECONDS_PER_DAY)
  if (chosenDeadline < earliestDeadline) return { message: 'End date must be at least 1 day from now.' }
  if (chosenDeadline > latestDeadline) return { message: `End date must be ${String(MAX_DURATION_DAYS)} days or less from now.` }
  return { goalMicroAlgos, chosenDeadline }
}

/**
 * Pin the cover and metadata for a new campaign.
 *
 * @param input Creator, signers, metadata fields, and cover file.
 * @param input.address Creator address.
 * @param input.chainId CAIP-2 chain id for the SIWA upload session.
 * @param input.signData Wallet message signer.
 * @param input.signTransactions Wallet transaction signer for the fallback.
 * @param input.title Campaign title.
 * @param input.description Off-chain description.
 * @param input.category Optional category.
 * @param input.file Cover image.
 * @returns The metadata URI, or the upload failure.
 */
export async function uploadAttachments(input: UploadInput): Promise<{ metadataUri: string } | UploadFailure> {
  try {
    const sign = adaptSignData(input.signData)
    const signTxn = adaptSignTransaction(input.signTransactions)
    const baseUrl = backendUrl()
    const coverUri = await uploadCover({
      baseUrl,
      address: input.address,
      chainId: input.chainId,
      sign,
      signTxn,
      file: input.file,
    })
    const metadataUri = await uploadMetadata({
      baseUrl,
      address: input.address,
      chainId: input.chainId,
      sign,
      signTxn,
      name: input.title.trim(),
      description: input.description.trim(),
      image: coverUri,
      category: input.category,
    })
    if (new TextEncoder().encode(metadataUri).length > MAX_METADATA_URI_BYTES) {
      return { message: `Metadata URI must be ${String(MAX_METADATA_URI_BYTES)} bytes or fewer.` }
    }
    return { metadataUri }
  } catch (error) {
    /* v8 ignore next - upload helpers throw Error; the String fallback is defensive. */
    return { message: error instanceof Error ? error.message : String(error) }
  }
}

interface UploadFailure {
  message: string
}

/**
 * Classify a create-flow failure into user copy and the session recovery flag.
 *
 * @param error The caught failure.
 * @param hasWallet Whether a wallet is active.
 * @param fallback Optional action-specific copy.
 * @returns The message and whether to disconnect the wallet.
 */
export function createFailure(error: unknown, hasWallet: boolean, fallback?: string): CreateFailure {
  logError('create', error)
  if (classifyError(error).type !== 'session') {
    return { message: fallback ?? errorMessage(error, 'create'), disconnect: false }
  }
  return {
    message: hasWallet
      ? 'Wallet session expired. Connect your wallet again to continue.'
      : 'Wallet session expired. Disconnect and reconnect your wallet, then try again.',
    disconnect: hasWallet,
  }
}
