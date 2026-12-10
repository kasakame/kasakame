import {
  CREATE_CAMPAIGN_MIN_BALANCE_MICRO_ALGOS,
  MAX_CAMPAIGN_DURATION_SECONDS,
  MAX_GOAL_MICRO_ALGOS,
  MAX_TITLE_BYTES,
  MIN_CAMPAIGN_DURATION_SECONDS,
  MIN_GOAL_MICRO_ALGOS,
  SECONDS_PER_DAY,
} from '@kasakame/constants'
import { fetchAccountBalance, fetchChainTimestamp } from '../../../lib/algorand'
import type { Result } from '../../../lib/errors'
import { VALIDATION_COPY } from '../../../lib/errors'
import { formatAlgo, parseAlgoToMicroAlgos } from '../../../lib/format'
import { appIdFromEnv } from '../../../utils/network/getAlgoClientConfigs'

// Contract durations in days, used for the picker bounds and the deadline check.
export const MIN_DURATION_DAYS = MIN_CAMPAIGN_DURATION_SECONDS / SECONDS_PER_DAY
export const MAX_DURATION_DAYS = MAX_CAMPAIGN_DURATION_SECONDS / SECONDS_PER_DAY
export const DEFAULT_DURATION_DAYS = 30
// The create transaction lands in a later block, so keep a margin over the 24-hour minimum.
export const DEADLINE_BUFFER_SECONDS = 300
const MILLIS_PER_SECOND = 1000
// Matches the backend metadata cap (projects/backend/src/uploads/routes.ts).
const MAX_DESCRIPTION_CHARS = 2_000

export interface ValidatedCreate {
  goalMicroAlgos: bigint
  chosenDeadline: bigint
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
}): Promise<Result<ValidatedCreate>> {
  // Creating without both deployments produces an unregistered campaign that rejects pledges.
  if (appIdFromEnv('VITE_REGISTRY_APP_ID') === 0n || appIdFromEnv('VITE_VAULT_APP_ID') === 0n) {
    return { message: 'Campaign creation is unavailable on this deployment. Try again later.' }
  }
  if (new TextEncoder().encode(input.title.trim()).length > MAX_TITLE_BYTES) {
    return { message: VALIDATION_COPY.titleTooLong }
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
  if (goalMicroAlgos < MIN_GOAL_MICRO_ALGOS) return { message: VALIDATION_COPY.goalBelowMinimum }
  if (goalMicroAlgos > MAX_GOAL_MICRO_ALGOS) return { message: VALIDATION_COPY.goalTooLarge }
  let balance: bigint
  try {
    balance = await fetchAccountBalance(input.address)
  } catch {
    return { message: 'Could not read your wallet balance. Check your connection and try again.' }
  }
  if (balance < CREATE_CAMPAIGN_MIN_BALANCE_MICRO_ALGOS) {
    return {
      message: `Creating a campaign locks about 0.59 ALGO plus network fees. Add ALGO to your wallet so it holds at least ${formatAlgo(CREATE_CAMPAIGN_MIN_BALANCE_MICRO_ALGOS)} ALGO.`,
    }
  }
  const now = await fetchChainTimestamp()
  const chosenDeadline = parseDeadline(input.deadline) ?? now + BigInt(DEFAULT_DURATION_DAYS * SECONDS_PER_DAY)
  const earliestDeadline = now + BigInt(MIN_DURATION_DAYS * SECONDS_PER_DAY + DEADLINE_BUFFER_SECONDS)
  const latestDeadline = now + BigInt(MAX_DURATION_DAYS * SECONDS_PER_DAY)
  if (chosenDeadline < earliestDeadline) return { message: VALIDATION_COPY.deadlineTooSoon }
  if (chosenDeadline > latestDeadline) return { message: VALIDATION_COPY.deadlineTooFar }
  return { goalMicroAlgos, chosenDeadline }
}
