import { algorandFixture } from '@algorandfoundation/algokit-utils/testing'
import { MICRO_ALGOS_PER_ALGO, MIN_REFUND_WINDOW_SECONDS } from '@kasakame/constants'
import { advanceTime } from '@kasakame/utils/testing'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  cancelPledge,
  claim,
  clearCachedCampaigns,
  deleteCampaign,
  fetchCampaign,
  fetchCampaignIds,
  fetchChainTimestamp,
  fetchMyLeaves,
  fetchMyPledgeTotal,
  fetchVaultBox,
  fetchVaultConfig,
  finalize,
  getCachedCampaigns,
  listCampaigns,
  pledge,
  refundWindowEndsAt,
  waitForIndexerCatchUp,
} from '../src/index.js'
import type { SdkStack } from './utils/index.js'
import {
  TEST_DEADLINE_SECONDS,
  advancePastDeadline,
  createTestCampaign,
  expectVaultBox,
  leafAt,
  session,
  setupSdkStack,
} from './utils/index.js'

describe('SDK read path (localnet)', () => {
  const fixture = algorandFixture()
  let stack: SdkStack

  beforeAll(async () => {
    stack = await setupSdkStack(fixture)
  })

  test('SDK-070 live, deleted, claimed, and finalized reads', { tags: ['happy', 'always'] }, async () => {
    const creator = await session(fixture, 50n)
    const backer = await session(fixture, 50n)
    const deadline = (await fetchChainTimestamp()) + TEST_DEADLINE_SECONDS

    const liveGoal = MICRO_ALGOS_PER_ALGO
    const { appId: liveId } = await createTestCampaign(creator, liveGoal, {
      deadline,
      title: 'SDK read live',
      uri: 'ipfs://sdk-read-live',
    })
    const remainingAmount = 2n * MICRO_ALGOS_PER_ALGO
    await pledge(liveId, backer, remainingAmount)
    await pledge(liveId, backer, MICRO_ALGOS_PER_ALGO)
    expect(await fetchMyPledgeTotal(liveId, backer.address)).toStrictEqual(remainingAmount + MICRO_ALGOS_PER_ALGO)

    const cancelled = leafAt(await fetchMyLeaves(liveId, backer.address), 1)
    await cancelPledge(liveId, backer, cancelled)
    expect(await fetchMyPledgeTotal(liveId, backer.address)).toStrictEqual(remainingAmount)

    const claimedGoal = 2n * MICRO_ALGOS_PER_ALGO
    const { appId: claimedId } = await createTestCampaign(creator, claimedGoal, {
      deadline,
      title: 'SDK read claimed',
      uri: 'ipfs://sdk-read-claimed',
    })
    await pledge(claimedId, backer, claimedGoal)

    const failedGoal = 10n * MICRO_ALGOS_PER_ALGO
    const { appId: failedId } = await createTestCampaign(creator, failedGoal, {
      deadline,
      title: 'SDK read deleted',
      uri: 'ipfs://sdk-read-deleted',
    })
    const failedAmount = 2n * MICRO_ALGOS_PER_ALGO
    await pledge(failedId, backer, failedAmount)
    await advancePastDeadline(fixture)
    await claim(claimedId, creator)
    await deleteCampaign(claimedId, creator)
    await deleteCampaign(failedId, creator)
    await waitForIndexerCatchUp()

    const now = await fetchChainTimestamp()
    const listed = await listCampaigns(backer.address)
    expect(listed.campaigns.map((campaign) => campaign.id)).toContain(liveId)
    expect(listed.campaigns.map((campaign) => campaign.id)).not.toContain(failedId)
    expect(listed.campaigns.map((campaign) => campaign.id)).not.toContain(claimedId)
    expect(listed.campaigns.find((campaign) => campaign.id === liveId)?.myPledgeMicroAlgos).toStrictEqual(remainingAmount)
    expect(listed.failures).toStrictEqual([])
    expect(getCachedCampaigns()?.campaigns.map((campaign) => campaign.id)).toStrictEqual(listed.campaigns.map((campaign) => campaign.id))
    clearCachedCampaigns()
    expect(getCachedCampaigns()).toBeUndefined()

    const live = await fetchCampaign(liveId, now, backer.address)
    expect(live).toMatchObject({
      id: liveId,
      title: 'SDK read live',
      metadataUri: 'ipfs://sdk-read-live',
      goalMicroAlgos: liveGoal,
      raisedMicroAlgos: remainingAmount,
      deadlineSeconds: deadline,
      status: 'successful',
      claimed: false,
      myPledgeMicroAlgos: remainingAmount,
    })
    expect(live.deleted).toBeUndefined()

    const deleted = await fetchCampaign(failedId, now)
    expect(deleted).toMatchObject({
      id: failedId,
      title: 'SDK read deleted',
      metadataUri: 'ipfs://sdk-read-deleted',
      goalMicroAlgos: failedGoal,
      raisedMicroAlgos: failedAmount,
      deadlineSeconds: deadline,
      status: 'failed',
      deleted: true,
    })

    const claimed = await fetchCampaign(claimedId, now)
    expect(claimed).toMatchObject({
      id: claimedId,
      title: 'SDK read claimed',
      metadataUri: 'ipfs://sdk-read-claimed',
      goalMicroAlgos: claimedGoal,
      raisedMicroAlgos: claimedGoal,
      deadlineSeconds: deadline,
      status: 'successful',
      claimed: true,
      deleted: true,
    })
    await expect(fetchVaultBox(claimedId)).rejects.toMatchObject({ type: 'not-found', code: 'vault-box-missing' })

    const enumerated = await fetchCampaignIds()
    expect(enumerated.has(liveId)).toBe(true)
    expect(enumerated.has(failedId)).toBe(true)
    expect(enumerated.has(claimedId)).toBe(false)

    const config = await fetchVaultConfig()
    expect(config.window).toStrictEqual(BigInt(MIN_REFUND_WINDOW_SECONDS))
    expect(config.sweepTarget).toMatch(/^[A-Z2-7]{58}$/u)
    expect(config.sweepTarget).not.toStrictEqual(stack.vaultAddress)
    const box = await fetchVaultBox(failedId)
    expectVaultBox(box, { status: 2 })
    const { settledAt } = box
    expect(settledAt).toBeGreaterThan(0n)
    expect(refundWindowEndsAt(settledAt, config.window)).toStrictEqual(settledAt + config.window)

    await advanceTime(fixture, MIN_REFUND_WINDOW_SECONDS + 4_000)
    await finalize(failedId, backer)
    await waitForIndexerCatchUp()
    await expect(fetchVaultBox(failedId)).rejects.toMatchObject({ type: 'not-found', code: 'vault-box-missing' })
    const afterFinalize = await fetchCampaignIds()
    expect(afterFinalize.has(failedId)).toBe(false)
    expect(afterFinalize.has(liveId)).toBe(true)
    expect(afterFinalize.has(claimedId)).toBe(false)
  })
})
