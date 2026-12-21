import { MAX_UINT64 } from '@kasakame/constants'

const MAX_APP_ID = MAX_UINT64.toString()

/** Canonical positive decimal integer pattern shared by campaign app IDs and catalog limits. */
export const POSITIVE_DECIMAL_PATTERN = /^[1-9]\d*$/u

/**
 * Whether a value is a canonical positive decimal uint64 campaign app ID.
 *
 * @param value Candidate app ID.
 * @returns True when the value is valid.
 */
export function isValidCampaignAppId(value: string): boolean {
  return (
    POSITIVE_DECIMAL_PATTERN.test(value) &&
    (value.length < MAX_APP_ID.length || (value.length === MAX_APP_ID.length && value <= MAX_APP_ID))
  )
}
