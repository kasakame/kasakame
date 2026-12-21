import { MAX_UINT64 } from '@kasakame/constants'

const MAX_APP_ID = MAX_UINT64.toString()
const APP_ID_PATTERN = /^[1-9]\d*$/u

/** Maximum decimal length of a canonical campaign app ID. */
export const MAX_CAMPAIGN_APP_ID_LENGTH = MAX_APP_ID.length

/**
 * Whether a value is a canonical positive decimal uint64 campaign app ID.
 *
 * @param value Candidate app ID.
 * @returns True when the value is valid.
 */
export function isValidCampaignAppId(value: string): boolean {
  return APP_ID_PATTERN.test(value) && (value.length < MAX_APP_ID.length || (value.length === MAX_APP_ID.length && value <= MAX_APP_ID))
}
