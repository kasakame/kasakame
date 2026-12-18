import { algorandFixture } from '@algorandfoundation/algokit-utils/testing'
import { MICRO_ALGOS_PER_ALGO } from '@kasakame/constants'
import { advanceTime, assertRejectedUnchanged } from '@kasakame/utils/testing'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  abortCampaign,
  claim,
  CONTRACT_CODES,
  deleteCampaign,
  fetchCampaign,
  fetchChainTimestamp,
  fetchMyLeaves,
  fetchVaultBox,
  isRegistered,
  pledge,
  refund,
  SdkError,
} from '../src/index.js'
import {
  advancePastDeadline,
  campaignSnapshot,
  createTestCampaign,
  expectLeaves,
  expectVaultBox,
  headerOf,
  leafAt,
  session,
  setupSdkStack,
  TEST_DEADLINE_SECONDS,
} from './utils/index.js'

describe('SDK scheduled, capped, and aborted campaigns (localnet)', () => {
  const fixture = algorandFixture()

  beforeAll(async () => {
    await setupSdkStack(fixture)
  })

  test(
    'SDK-120 scheduled campaign rejects pre-start pledges and accepts pledges after startsAt',
    { tags: ['happy', 'always'] },
    async () => {
      const creator = await session(fixture, 50n)
      const backer = await session(fixture, 50n)
      const startOffset = 3_600n
      const startsAtSeconds = (await fetchChainTimestamp()) + startOffset
      const { appId } = await createTestCampaign(creator, 10n * MICRO_ALGOS_PER_ALGO, {
        startsAtSeconds,
        deadline: startsAtSeconds + TEST_DEADLINE_SECONDS,
      })

      const header = await headerOf(appId)
      expect(header.startsAtSeconds).toStrictEqual(startsAtSeconds)

      const snapshot = () => campaignSnapshot(appId, backer.address)
      await assertRejectedUnchanged(
        () => pledge(appId, backer, 2n * MICRO_ALGOS_PER_ALGO),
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

      await advanceTime(fixture, Number(startOffset) + 1)
      const amount = 2n * MICRO_ALGOS_PER_ALGO
      await pledge(appId, backer, amount)
      expect((await headerOf(appId)).raisedMicroAlgos).toStrictEqual(amount)
      expectLeaves(await fetchMyLeaves(appId, backer.address), [{ position: 0, amount }])
    },
  )

  test(
    'SDK-121 hard-capped campaign tracks remaining capacity, rejects overflow, and claims at cap',
    { tags: ['happy', 'always'] },
    async () => {
      const creator = await session(fixture, 50n)
      const backerA = await session(fixture, 50n)
      const backerB = await session(fixture, 50n)
      const goal = 5n * MICRO_ALGOS_PER_ALGO
      const hardCap = 8n * MICRO_ALGOS_PER_ALGO
      const { appId } = await createTestCampaign(creator, goal, { hardCapMicroAlgos: hardCap })

      const initialView = await fetchCampaign(appId, await fetchChainTimestamp())
      expect(initialView.hardCapMicroAlgos).toStrictEqual(hardCap)
      expect(initialView.remainingCapacityMicroAlgos).toStrictEqual(hardCap)

      await pledge(appId, backerA, 5n * MICRO_ALGOS_PER_ALGO)
      const midView = await fetchCampaign(appId, await fetchChainTimestamp())
      expect(midView.remainingCapacityMicroAlgos).toStrictEqual(3n * MICRO_ALGOS_PER_ALGO)

      const snapshot = () => campaignSnapshot(appId, backerB.address)
      await assertRejectedUnchanged(
        () => pledge(appId, backerB, 4n * MICRO_ALGOS_PER_ALGO),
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

      await pledge(appId, backerB, 3n * MICRO_ALGOS_PER_ALGO)
      const fullView = await fetchCampaign(appId, await fetchChainTimestamp())
      expect(fullView.remainingCapacityMicroAlgos).toStrictEqual(0n)

      await advancePastDeadline(fixture)
      await claim(appId, creator)
      expectVaultBox(await fetchVaultBox(appId), { status: 3, paidIn: hardCap, paidOut: hardCap })
    },
  )

  test(
    'SDK-122 creator early abort settles vault to Failed, refunds before deadline, and deletes',
    { tags: ['happy', 'always'] },
    async () => {
      const creator = await session(fixture, 50n)
      const backer = await session(fixture, 50n)
      const { appId } = await createTestCampaign(creator, 10n * MICRO_ALGOS_PER_ALGO)
      const amount = 3n * MICRO_ALGOS_PER_ALGO
      await pledge(appId, backer, amount)

      await abortCampaign(appId, creator)
      expect((await headerOf(appId)).status).toStrictEqual('failed')
      expectVaultBox(await fetchVaultBox(appId), { status: 2, paidIn: amount, paidOut: 0n })

      const leaf = leafAt(await fetchMyLeaves(appId, backer.address), 0)
      await refund(appId, backer, leaf)
      expectLeaves(await fetchMyLeaves(appId, backer.address), [])
      expectVaultBox(await fetchVaultBox(appId), { status: 2, paidIn: amount, paidOut: amount })

      await deleteCampaign(appId, creator)
      expect(await isRegistered(appId)).toBe(false)
      const deletedHeader = await headerOf(appId)
      expect(deletedHeader.deleted).toBe(true)
      expect(deletedHeader.status).toStrictEqual('failed')
    },
  )
})
