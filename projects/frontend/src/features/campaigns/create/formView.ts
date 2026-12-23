import { MAX_CAMPAIGN_LEAD_SECONDS } from '@kasakame/constants'
import { formatDeadline, toDateTimeLocal } from '../../../lib/format'
import type { DeadlineBounds } from './validation'
import { CONFIRMATION_BUFFER_SECONDS, createDeadlineBounds, isScheduledStartInRange, parseDeadline } from './validation'

// The picker has minute precision, so minimums round up and maximums round down.
const SECONDS_PER_MINUTE = 60n

function floorToMinute(seconds: bigint): bigint {
  return seconds - (seconds % SECONDS_PER_MINUTE)
}

function ceilToMinute(seconds: bigint): bigint {
  const remainder = seconds % SECONDS_PER_MINUTE
  return remainder === 0n ? seconds : seconds + (SECONDS_PER_MINUTE - remainder)
}

interface CreateFormView {
  deadlinePreview: string | undefined
  deadlineRange: string
  startsAtPreview: string | undefined
  minStartsAt: string | undefined
  maxStartsAt: string | undefined
  minDeadline: string | undefined
  maxDeadline: string | undefined
}

function describeDeadlineRange(bounds: DeadlineBounds | undefined, scheduledStartsAt: bigint | undefined, invalidStart: boolean): string {
  if (bounds === undefined) return 'Between 1 and 180 days after the campaign starts.'
  if (invalidStart) return 'Choose a valid start date and time to see the allowed end date range.'
  if (scheduledStartsAt === undefined) return 'Between 1 and 180 days from now.'
  return `Between ${formatDeadline(bounds.earliest)} and ${formatDeadline(bounds.latest)}.`
}

/**
 * Derive the helper previews and picker bounds for the create form.
 *
 * @param chainNow Current chain time, or null until it loads.
 * @param startsAt Optional start input value.
 * @param deadline Deadline input value.
 * @returns Helper copy, formatted previews, and input bounds.
 */
export function createFormView(chainNow: bigint | null, startsAt: string, deadline: string): CreateFormView {
  const chosenDeadline = parseDeadline(deadline)
  const chosenStartsAt = parseDeadline(startsAt)
  const scheduledStartsAt =
    chosenStartsAt !== undefined && chainNow !== null && isScheduledStartInRange(chainNow, chosenStartsAt) ? chosenStartsAt : undefined
  const invalidStart = startsAt.trim() !== '' && chainNow !== null && scheduledStartsAt === undefined
  const bounds = chainNow === null ? undefined : createDeadlineBounds(chainNow, scheduledStartsAt)
  return {
    deadlinePreview: chosenDeadline === undefined ? undefined : formatDeadline(chosenDeadline),
    deadlineRange: describeDeadlineRange(bounds, scheduledStartsAt, invalidStart),
    startsAtPreview: chosenStartsAt === undefined ? undefined : formatDeadline(chosenStartsAt),
    minStartsAt: chainNow === null ? undefined : toDateTimeLocal(ceilToMinute(chainNow + BigInt(CONFIRMATION_BUFFER_SECONDS))),
    maxStartsAt: chainNow === null ? undefined : toDateTimeLocal(floorToMinute(chainNow + BigInt(MAX_CAMPAIGN_LEAD_SECONDS))),
    minDeadline: bounds === undefined ? undefined : toDateTimeLocal(ceilToMinute(bounds.earliest)),
    maxDeadline: bounds === undefined ? undefined : toDateTimeLocal(floorToMinute(bounds.latest)),
  }
}
