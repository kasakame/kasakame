import { describe, expect, it } from 'vitest'
import { CAMPAIGN_NOW_SECONDS, campaignViewModel } from '../../../test/campaign'
import { campaignCapacity, campaignCapReached, campaignScheduledStart } from './campaignState'

describe('campaignScheduledStart', () => {
  it('returns the start while an open campaign is scheduled in the future', () => {
    const future = CAMPAIGN_NOW_SECONDS + 3_600n
    expect(campaignScheduledStart(campaignViewModel('open', { startsAtSeconds: future }), CAMPAIGN_NOW_SECONDS)).toBe(future)
  })

  it('returns undefined for immediate, started, and non-open campaigns', () => {
    const future = CAMPAIGN_NOW_SECONDS + 3_600n
    expect(campaignScheduledStart(campaignViewModel('open'), CAMPAIGN_NOW_SECONDS)).toBeUndefined()
    expect(
      campaignScheduledStart(campaignViewModel('open', { startsAtSeconds: CAMPAIGN_NOW_SECONDS }), CAMPAIGN_NOW_SECONDS),
    ).toBeUndefined()
    expect(
      campaignScheduledStart(campaignViewModel('open', { startsAtSeconds: CAMPAIGN_NOW_SECONDS - 1n }), CAMPAIGN_NOW_SECONDS),
    ).toBeUndefined()
    expect(campaignScheduledStart(campaignViewModel('successful', { startsAtSeconds: future }), CAMPAIGN_NOW_SECONDS)).toBeUndefined()
    expect(campaignScheduledStart(campaignViewModel('failed', { startsAtSeconds: future }), CAMPAIGN_NOW_SECONDS)).toBeUndefined()
  })
})

describe('campaignCapacity', () => {
  it('returns undefined for uncapped or incomplete campaign data', () => {
    expect(campaignCapacity(campaignViewModel('open'))).toBeUndefined()
    expect(campaignCapacity(campaignViewModel('open', { hardCapMicroAlgos: 0n, remainingCapacityMicroAlgos: 0n }))).toBeUndefined()
    expect(campaignCapacity(campaignViewModel('open', { hardCapMicroAlgos: 20_000_000n }))).toBeUndefined()
  })

  it('returns the supplied cap and remaining capacity', () => {
    expect(
      campaignCapacity(campaignViewModel('open', { hardCapMicroAlgos: 20_000_000n, remainingCapacityMicroAlgos: 5_000_000n })),
    ).toStrictEqual({ hardCapMicroAlgos: 20_000_000n, remainingCapacityMicroAlgos: 5_000_000n })
  })
})

describe('campaignCapReached', () => {
  it('is true only for an open capped campaign with zero remaining capacity', () => {
    expect(campaignCapReached(campaignViewModel('open', { hardCapMicroAlgos: 20_000_000n, remainingCapacityMicroAlgos: 0n }))).toBe(true)
    expect(campaignCapReached(campaignViewModel('open', { hardCapMicroAlgos: 20_000_000n, remainingCapacityMicroAlgos: 1n }))).toBe(false)
    expect(campaignCapReached(campaignViewModel('open'))).toBe(false)
    expect(campaignCapReached(campaignViewModel('successful', { hardCapMicroAlgos: 20_000_000n, remainingCapacityMicroAlgos: 0n }))).toBe(
      false,
    )
    expect(campaignCapReached(campaignViewModel('failed', { hardCapMicroAlgos: 20_000_000n, remainingCapacityMicroAlgos: 0n }))).toBe(false)
  })
})
