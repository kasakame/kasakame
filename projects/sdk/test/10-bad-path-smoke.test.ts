import { algorandFixture } from '@algorandfoundation/algokit-utils/testing'
import { MICRO_ALGOS_PER_ALGO } from '@kasakame/constants'
import { assertRejectedUnchanged } from '@kasakame/utils/testing'
import assert from 'node:assert/strict'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  abortCampaign,
  cancelPledge,
  CONTRACT_CODES,
  fetchChainTimestamp,
  fetchMyLeaves,
  fetchVaultBox,
  pledge,
  refund,
  SdkError,
} from '../src/index.js'
import {
  advancePastDeadline,
  campaignSnapshot,
  createTestCampaign,
  leafAt,
  session,
  setupSdkStack,
  TEST_DEADLINE_SECONDS,
} from './utils/index.js'

describe('SDK bad-path smoke (localnet)', () => {
  const fixture = algorandFixture()

  beforeAll(async () => {
    await setupSdkStack(fixture)
  })

  test('SDK-100 creator pledge is rejected without creating a leaf or box', { tags: ['bad', 'always'] }, async () => {
    const creator = await session(fixture, 50n)
    const { appId } = await createTestCampaign(creator, 10n * MICRO_ALGOS_PER_ALGO)
    const snapshot = () => campaignSnapshot(appId, creator.address)
    expect(await snapshot()).toStrictEqual({ leaves: [], box: undefined, raised: 0n })

    await assertRejectedUnchanged(
      () => pledge(appId, creator, MICRO_ALGOS_PER_ALGO),
      snapshot,
      (error: unknown) => {
        expect(error).toBeInstanceOf(SdkError)
        expect(error).toMatchObject({
          type: 'contract',
          code: 'creator-cannot-pledge-to-their-own-campaign',
          operation: 'pledge',
          appId,
        })
        assert(error instanceof Error)
        expect(error.message).toMatch(/creator cannot pledge to their own campaign/u)
        return true
      },
    )
    expect(await snapshot()).toStrictEqual({ leaves: [], box: undefined, raised: 0n })
  })

  test('SDK-101 post-deadline cancel is rejected and keeps the leaf', { tags: ['bad', 'always'] }, async () => {
    const creator = await session(fixture, 50n)
    const backer = await session(fixture, 50n)
    const { appId } = await createTestCampaign(creator, 10n * MICRO_ALGOS_PER_ALGO)
    const amount = 2n * MICRO_ALGOS_PER_ALGO
    await pledge(appId, backer, amount)
    const leaf = leafAt(await fetchMyLeaves(appId, backer.address), 0)
    const boxBefore = await fetchVaultBox(appId)
    await advancePastDeadline(fixture)
    const snapshot = () => campaignSnapshot(appId, backer.address)

    await assertRejectedUnchanged(
      () => cancelPledge(appId, backer, leaf),
      snapshot,
      (error: unknown) => {
        expect(error).toBeInstanceOf(SdkError)
        expect(error).toMatchObject({ type: 'contract', code: 'pledging-is-closed', operation: 'cancelPledge', appId })
        assert(error instanceof Error)
        expect(error.message).toMatch(/pledging is closed/u)
        return true
      },
    )
    expect(await snapshot()).toStrictEqual({ leaves: [leaf], box: boxBefore, raised: amount })
  })

  test('SDK-102 pre-deadline refund is rejected without routing to the vault', { tags: ['bad', 'always'] }, async () => {
    const creator = await session(fixture, 50n)
    const backer = await session(fixture, 50n)
    const { appId } = await createTestCampaign(creator, 10n * MICRO_ALGOS_PER_ALGO)
    const amount = 2n * MICRO_ALGOS_PER_ALGO
    await pledge(appId, backer, amount)
    const leaf = leafAt(await fetchMyLeaves(appId, backer.address), 0)
    const boxBefore = await fetchVaultBox(appId)
    expect(boxBefore.status).toStrictEqual(1)
    expect(boxBefore.paidOut).toStrictEqual(0n)
    const snapshot = () => campaignSnapshot(appId, backer.address)

    await assertRejectedUnchanged(
      () => refund(appId, backer, leaf),
      snapshot,
      (error: unknown) => {
        expect(error).toBeInstanceOf(SdkError)
        expect(error).toMatchObject({ type: 'contract', code: 'deadline-has-not-passed', operation: 'refund', appId })
        assert(error instanceof Error)
        expect(error.message).toMatch(/deadline has not passed/u)
        return true
      },
    )
    expect(await snapshot()).toStrictEqual({ leaves: [leaf], box: boxBefore, raised: amount })
  })

  test('SDK-103 a second refund of a spent leaf reports a stale proof', { tags: ['bad', 'always'] }, async () => {
    const creator = await session(fixture, 50n)
    const backer = await session(fixture, 50n)
    const { appId } = await createTestCampaign(creator, 10n * MICRO_ALGOS_PER_ALGO)
    const amount = 2n * MICRO_ALGOS_PER_ALGO
    await pledge(appId, backer, amount)
    const leaf = leafAt(await fetchMyLeaves(appId, backer.address), 0)
    await advancePastDeadline(fixture)
    await refund(appId, backer, leaf)

    const error = await refund(appId, backer, leaf).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(SdkError)
    expect(error).toMatchObject({ type: 'contract', operation: 'refund', appId })
    assert(error instanceof SdkError)
    expect(['stale-or-forged-frontier', 'proof-does-not-match-root']).toContain(error.code)
    expect(error.message).toMatch(/proof does not match root|stale or forged frontier/u)
  })

  test('SDK-104 pre-start pledge is rejected without creating a leaf or box', { tags: ['bad', 'always'] }, async () => {
    const creator = await session(fixture, 50n)
    const backer = await session(fixture, 50n)
    const startsAtSeconds = (await fetchChainTimestamp()) + 3_600n
    const { appId } = await createTestCampaign(creator, 10n * MICRO_ALGOS_PER_ALGO, {
      startsAtSeconds,
      deadline: startsAtSeconds + TEST_DEADLINE_SECONDS,
    })
    const snapshot = () => campaignSnapshot(appId, backer.address)

    await assertRejectedUnchanged(
      () => pledge(appId, backer, MICRO_ALGOS_PER_ALGO),
      snapshot,
      (error: unknown) => {
        expect(error).toBeInstanceOf(SdkError)
        expect(error).toMatchObject({
          type: 'contract',
          code: CONTRACT_CODES.campaignHasNotStartedYet,
          operation: 'pledge',
          appId,
        })
        return true
      },
    )
  })

  test('SDK-105 pledge exceeding hardCap is rejected without mutating state', { tags: ['bad', 'always'] }, async () => {
    const creator = await session(fixture, 50n)
    const backer = await session(fixture, 50n)
    const { appId } = await createTestCampaign(creator, 5n * MICRO_ALGOS_PER_ALGO, {
      hardCapMicroAlgos: 6n * MICRO_ALGOS_PER_ALGO,
    })
    const snapshot = () => campaignSnapshot(appId, backer.address)

    await assertRejectedUnchanged(
      () => pledge(appId, backer, 7n * MICRO_ALGOS_PER_ALGO),
      snapshot,
      (error: unknown) => {
        expect(error).toBeInstanceOf(SdkError)
        expect(error).toMatchObject({
          type: 'contract',
          code: CONTRACT_CODES.pledgeExceedsHardCap,
          operation: 'pledge',
          appId,
        })
        return true
      },
    )
  })

  test('SDK-106 non-creator and post-deadline abort are rejected without mutating state', { tags: ['bad', 'always'] }, async () => {
    const creator = await session(fixture, 50n)
    const stranger = await session(fixture, 50n)
    const { appId } = await createTestCampaign(creator, 10n * MICRO_ALGOS_PER_ALGO)
    const snapshot = () => campaignSnapshot(appId, stranger.address)

    await assertRejectedUnchanged(
      () => abortCampaign(appId, stranger),
      snapshot,
      (error: unknown) => {
        expect(error).toBeInstanceOf(SdkError)
        expect(error).toMatchObject({
          type: 'contract',
          code: CONTRACT_CODES.onlyTheCreatorCanAbort,
          operation: 'abortCampaign',
          appId,
        })
        return true
      },
    )

    await advancePastDeadline(fixture)
    await assertRejectedUnchanged(
      () => abortCampaign(appId, creator),
      snapshot,
      (error: unknown) => {
        expect(error).toBeInstanceOf(SdkError)
        expect(error).toMatchObject({
          type: 'contract',
          code: CONTRACT_CODES.deadlineHasPassed,
          operation: 'abortCampaign',
          appId,
        })
        return true
      },
    )
  })
})
