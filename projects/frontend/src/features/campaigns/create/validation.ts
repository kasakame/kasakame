import {
  CREATE_CAMPAIGN_MIN_BALANCE_MICRO_ALGOS,
  MAX_CAMPAIGN_DURATION_SECONDS,
  MAX_CAMPAIGN_LEAD_SECONDS,
  MAX_GOAL_MICRO_ALGOS,
  MAX_TITLE_BYTES,
  MIN_CAMPAIGN_DURATION_SECONDS,
  MIN_GOAL_MICRO_ALGOS,
} from '@kasakame/constants'
import { fetchChainTimestamp } from '../../../lib/algorand'
import type { Result } from '../../../lib/errors'
import { VALIDATION_COPY } from '../../../lib/errors'
import { formatAlgo, parseAlgoToMicroAlgos } from '../../../lib/format'
import { appIdFromEnv } from '../../../utils/network/getAlgoClientConfigs'
import { validateAmount } from '../shared/amount'

export const DEFAULT_DURATION_DAYS = 30
// The create transaction lands in a later block, so keep a margin over live time bounds.
export const CONFIRMATION_BUFFER_SECONDS = 300
const MILLIS_PER_SECOND = 1000
// Matches the backend metadata cap (projects/backend/src/uploads/routes.ts).
const MAX_DESCRIPTION_CHARS = 2_000

export interface ValidatedCreate {
  goalMicroAlgos: bigint
  chosenDeadline: bigint
  startsAtSeconds?: bigint
  hardCapMicroAlgos?: bigint
}

export interface DeadlineBounds {
  earliest: bigint
  latest: bigint
}

export type CreateField = 'title' | 'cover' | 'description' | 'goal' | 'hardCap' | 'startsAt' | 'deadline'

export type CreateFieldErrors = Partial<Record<CreateField, string>>

export type CreateValidationResult = ValidatedCreate | { message: string; field?: CreateField }

export const CREATE_REQUIRED_COPY = {
  title: 'Title is required.',
  description: 'Description is required.',
  goal: 'Goal is required.',
  deadline: 'Choose an end date and time.',
} as const

/**
 * Required-field errors for the create-campaign form and validation.
 *
 * @param input Required text fields.
 * @param input.title Campaign title.
 * @param input.description Off-chain description.
 * @param input.goal Goal in ALGO text.
 * @param input.deadline Deadline input value.
 * @returns Errors keyed by field for every missing value.
 */
export function requiredCreateFieldErrors(input: {
  title: string
  description: string
  goal: string
  deadline: string
}): CreateFieldErrors {
  const errors: CreateFieldErrors = {}
  if (input.title.trim() === '') errors.title = CREATE_REQUIRED_COPY.title
  if (input.description.trim() === '') errors.description = CREATE_REQUIRED_COPY.description
  if (input.goal.trim() === '') errors.goal = CREATE_REQUIRED_COPY.goal
  if (input.deadline === '') errors.deadline = CREATE_REQUIRED_COPY.deadline
  return errors
}

function firstRequiredCreateError(errors: CreateFieldErrors): { message: string; field: CreateField } | undefined {
  if (errors.title !== undefined) return { message: errors.title, field: 'title' }
  if (errors.description !== undefined) return { message: errors.description, field: 'description' }
  if (errors.goal !== undefined) return { message: errors.goal, field: 'goal' }
  if (errors.deadline !== undefined) return { message: errors.deadline, field: 'deadline' }
  return undefined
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
 * Compute the allowed deadline range for an immediate or scheduled campaign.
 *
 * @param nowSeconds Current chain time.
 * @param startsAtSeconds Optional scheduled start; only immediate deadlines add the transaction buffer.
 * @returns Earliest and latest allowed UNIX-second deadlines.
 */
export function createDeadlineBounds(nowSeconds: bigint, startsAtSeconds?: bigint): DeadlineBounds {
  const base = startsAtSeconds ?? nowSeconds
  const earliest = base + BigInt(MIN_CAMPAIGN_DURATION_SECONDS) + (startsAtSeconds === undefined ? BigInt(CONFIRMATION_BUFFER_SECONDS) : 0n)
  return { earliest, latest: base + BigInt(MAX_CAMPAIGN_DURATION_SECONDS) }
}

/**
 * Whether a scheduled start respects the confirmation buffer and the 90-day lead.
 *
 * @param nowSeconds Current chain time.
 * @param startsAtSeconds Scheduled start as UNIX seconds.
 * @returns True when the scheduled start is allowed.
 */
export function isScheduledStartInRange(nowSeconds: bigint, startsAtSeconds: bigint): boolean {
  return (
    startsAtSeconds >= nowSeconds + BigInt(CONFIRMATION_BUFFER_SECONDS) && startsAtSeconds <= nowSeconds + BigInt(MAX_CAMPAIGN_LEAD_SECONDS)
  )
}

function parseStartTime(value: string | undefined): Result<bigint | undefined> {
  const text = value?.trim() ?? ''
  if (text === '') return undefined
  const parsed = parseDeadline(text)
  return parsed ?? { message: VALIDATION_COPY.startTimeInvalid }
}

function parseHardCap(value: string | undefined, goalMicroAlgos: bigint): Result<bigint | undefined> {
  const text = value?.trim() ?? ''
  if (text === '') return undefined
  let parsed: bigint
  try {
    parsed = parseAlgoToMicroAlgos(text)
  } catch {
    return { message: VALIDATION_COPY.hardCapInvalid }
  }
  if (parsed < goalMicroAlgos) return { message: VALIDATION_COPY.hardCapBelowGoal }
  if (parsed > MAX_GOAL_MICRO_ALGOS) return { message: VALIDATION_COPY.hardCapTooLarge }
  return parsed
}

function checkSchedule(
  startsAtSeconds: bigint | undefined,
  nowSeconds: bigint,
  deadlineSeconds: bigint,
): { message: string; field: CreateField } | undefined {
  if (startsAtSeconds !== undefined) {
    if (startsAtSeconds < nowSeconds + BigInt(CONFIRMATION_BUFFER_SECONDS)) {
      return { message: VALIDATION_COPY.startTimeTooSoon, field: 'startsAt' }
    }
    if (!isScheduledStartInRange(nowSeconds, startsAtSeconds)) {
      return { message: VALIDATION_COPY.startTimeTooFar, field: 'startsAt' }
    }
  }
  const bounds = createDeadlineBounds(nowSeconds, startsAtSeconds)
  if (deadlineSeconds < bounds.earliest) return { message: VALIDATION_COPY.deadlineTooSoon, field: 'deadline' }
  if (deadlineSeconds > bounds.latest) return { message: VALIDATION_COPY.deadlineTooFar, field: 'deadline' }
  return undefined
}

/**
 * Check every pre-submit rule: deployments, input bounds, wallet balance, schedule, cap, and deadline.
 *
 * @param input Form values and the creator address.
 * @param input.title Campaign title, trimmed before the byte check.
 * @param input.description Off-chain description.
 * @param input.goal Goal in ALGO text.
 * @param input.deadline Deadline input value.
 * @param input.startsAt Optional start input value; blank starts immediately.
 * @param input.hardCap Optional Max Goal in ALGO text; blank leaves funding uncapped.
 * @param input.address Creator address.
 * @returns The transaction inputs, or the first user-facing failure.
 */
export async function validateCreate(input: {
  title: string
  description: string
  goal: string
  deadline: string
  startsAt?: string
  hardCap?: string
  address: string
}): Promise<CreateValidationResult> {
  // Creating without both deployments produces a campaign whose setup can never finish, which rejects pledges.
  if (appIdFromEnv('VITE_REGISTRY_APP_ID') === 0n || appIdFromEnv('VITE_VAULT_APP_ID') === 0n) {
    return { message: 'Campaign creation is unavailable on this deployment. Try again later.' }
  }
  const requiredError = firstRequiredCreateError(requiredCreateFieldErrors(input))
  if (requiredError !== undefined) return requiredError
  if (new TextEncoder().encode(input.title.trim()).length > MAX_TITLE_BYTES) {
    return { message: VALIDATION_COPY.titleTooLong, field: 'title' }
  }
  if (input.description.trim().length > MAX_DESCRIPTION_CHARS) {
    return { message: `Description must be ${String(MAX_DESCRIPTION_CHARS)} characters or fewer.`, field: 'description' }
  }
  const goalMicroAlgos = await validateAmount(input.goal, input.address, {
    min: MIN_GOAL_MICRO_ALGOS,
    minMessage: VALIDATION_COPY.goalBelowMinimum,
    max: MAX_GOAL_MICRO_ALGOS,
    maxMessage: VALIDATION_COPY.goalTooLarge,
    invalidMessage: 'Enter a valid goal in ALGO with up to 6 decimals.',
    requiredBalance: () => CREATE_CAMPAIGN_MIN_BALANCE_MICRO_ALGOS,
    shortfall: (needed) => `Your wallet needs at least ${formatAlgo(needed)} ALGO to create a campaign (app storage and fees).`,
  })
  if (typeof goalMicroAlgos !== 'bigint') {
    return goalMicroAlgos.invalid ? { message: goalMicroAlgos.message, field: 'goal' } : { message: goalMicroAlgos.message }
  }
  const startsAtSeconds = parseStartTime(input.startsAt)
  if (typeof startsAtSeconds === 'object') return { ...startsAtSeconds, field: 'startsAt' }
  const hardCapMicroAlgos = parseHardCap(input.hardCap, goalMicroAlgos)
  if (typeof hardCapMicroAlgos === 'object') return { ...hardCapMicroAlgos, field: 'hardCap' }
  const chosenDeadline = parseDeadline(input.deadline)
  if (chosenDeadline === undefined) return { message: CREATE_REQUIRED_COPY.deadline, field: 'deadline' }
  const now = await fetchChainTimestamp()
  const timingError = checkSchedule(startsAtSeconds, now, chosenDeadline)
  if (timingError !== undefined) return timingError
  const result: ValidatedCreate = { goalMicroAlgos, chosenDeadline }
  if (startsAtSeconds !== undefined) result.startsAtSeconds = startsAtSeconds
  if (hardCapMicroAlgos !== undefined) result.hardCapMicroAlgos = hardCapMicroAlgos
  return result
}
