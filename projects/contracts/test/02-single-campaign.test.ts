import { algorandFixture } from '@algorandfoundation/algokit-utils/testing'
import type { AppClient } from '@algorandfoundation/algokit-utils/types/app-client'
import { CAMPAIGN_STATUS_FAILED, MICRO_ALGOS_PER_ALGO, MIN_PLEDGE_MICRO_ALGOS, SECONDS_PER_DAY } from '@kasakame/constants'
import { advanceTime } from '@kasakame/utils/testing'
import type { Account } from 'algosdk'
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { ContractStack } from './utils'
import {
  ClaimTreeOracle,
  DEFAULT_GOAL,
  abortCampaign,
  asBigInt,
  campaignBox,
  campaignBoxExists,
  campaignState,
  claimCampaign,
  deleteCampaign,
  deployCampaign,
  deployStack,
  expectSendRejected,
  isRegistered,
  pledge,
  spendCampaign,
  spendVault,
} from './utils'

interface CampaignFixture {
  appClient: AppClient
  appId: bigint
}

/**
 * 02 - one campaign: pledge -> cancel -> delete, plus standalone tests that run alone with `vitest -t <ID>`.
 */
describe('02 single campaign', () => {
  const fixture = algorandFixture()
  let stack: ContractStack

  beforeAll(async () => {
    stack = await deployStack(fixture)
  })

  describe('campaign A lifecycle', { tags: ['smoke', 'happy', 'chain'] }, () => {
    let broken = false
    let creator: Account
    let backer: Account
    let campaign: CampaignFixture
    let oracle: ClaimTreeOracle
    let txid: string

    beforeEach((ctx) => {
      ctx.skip(broken, 'a previous single-campaign step failed')
    })

    afterEach((ctx) => {
      ctx.onTestFailed(() => {
        broken = true
      })
    })

    test('CON-010 create campaign A', async () => {
      creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      campaign = await deployCampaign(stack, creator.addr.toString())
      oracle = new ClaimTreeOracle()

      expect((await campaignState(campaign.appClient)).n).toStrictEqual(0n)
      expect((await campaignState(campaign.appClient)).raised).toStrictEqual(0n)
      expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
      expect(await isRegistered(stack.registry.client, campaign.appId, stack.ownerAddress)).toStrictEqual(true)
    })

    test('CON-011 pledge to campaign A', async () => {
      backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      txid = await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)

      const state = await campaignState(campaign.appClient)
      expect(state.n).toStrictEqual(1n)
      expect(state.raised).toStrictEqual(2n * MICRO_ALGOS_PER_ALGO)
      expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(true)
    })

    test('CON-012 cancel the pledge', async () => {
      await spendCampaign(
        stack,
        campaign.appClient,
        campaign.appId,
        backer.addr.toString(),
        0,
        2n * MICRO_ALGOS_PER_ALGO,
        txid,
        'cancelPledge(uint64,uint64,byte[32],byte[])void',
        oracle,
      )

      expect((await campaignState(campaign.appClient)).raised).toStrictEqual(0n)
    })

    test('CON-013 delete the cancelled campaign', async () => {
      await deleteCampaign(stack, campaign.appId, creator.addr.toString(), { vaultBoxRelease: true })

      await expect(stack.algorand.app.getById(campaign.appId)).rejects.toThrow()
      expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
      expect(await isRegistered(stack.registry.client, campaign.appId, stack.ownerAddress)).toStrictEqual(false)
    })
  })

  test('CON-014 delete a pristine campaign, registered and unregistered', { tags: ['smoke', 'happy', 'always'] }, async () => {
    const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const campaign = await deployCampaign(stack, creator.addr.toString())

    await deleteCampaign(stack, campaign.appId, creator.addr.toString())

    await expect(stack.algorand.app.getById(campaign.appId)).rejects.toThrow()
    expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)

    const unregisteredCreator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const unregistered = await deployCampaign(stack, unregisteredCreator.addr.toString(), { register: false })
    await deleteCampaign(stack, unregistered.appId, unregisteredCreator.addr.toString(), { registered: false })
    await expect(stack.algorand.app.getById(unregistered.appId)).rejects.toThrow()
  })

  test('CON-015 single-test happy path: create, pledge, cancel, delete', { tags: ['smoke', 'happy', 'always'] }, async () => {
    const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const campaign = await deployCampaign(stack, creator.addr.toString())
    const oracle = new ClaimTreeOracle()

    const txid = await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)
    await spendCampaign(
      stack,
      campaign.appClient,
      campaign.appId,
      backer.addr.toString(),
      0,
      2n * MICRO_ALGOS_PER_ALGO,
      txid,
      'cancelPledge(uint64,uint64,byte[32],byte[])void',
      oracle,
    )
    await deleteCampaign(stack, campaign.appId, creator.addr.toString(), { vaultBoxRelease: true })

    await expect(stack.algorand.app.getById(campaign.appId)).rejects.toThrow()
  })

  test('CON-016 a minimum pledge is accepted and cancelled', { tags: ['happy', 'always'] }, async () => {
    const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const campaign = await deployCampaign(stack, creator.addr.toString())
    const oracle = new ClaimTreeOracle()

    const txid = await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), MIN_PLEDGE_MICRO_ALGOS, oracle)
    expect((await campaignState(campaign.appClient)).raised).toStrictEqual(MIN_PLEDGE_MICRO_ALGOS)
    expect((await campaignBox(stack.vault.client, campaign.appId)).paidIn).toStrictEqual(MIN_PLEDGE_MICRO_ALGOS)

    await spendCampaign(
      stack,
      campaign.appClient,
      campaign.appId,
      backer.addr.toString(),
      0,
      MIN_PLEDGE_MICRO_ALGOS,
      txid,
      'cancelPledge(uint64,uint64,byte[32],byte[])void',
      oracle,
    )
    expect((await campaignState(campaign.appClient)).raised).toStrictEqual(0n)

    await deleteCampaign(stack, campaign.appId, creator.addr.toString(), { vaultBoxRelease: true })
  })

  test(
    'CON-017 a scheduled campaign rejects pledges before start, accepts pledges at start, and deletes cleanly',
    { tags: ['smoke', 'happy', 'always'] },
    async () => {
      const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const startOffset = 3_600
      const campaign = await deployCampaign(stack, creator.addr.toString(), { startsAtOffset: startOffset })
      const oracle = new ClaimTreeOracle()

      await expectSendRejected(
        stack,
        campaign.appId,
        () => pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), MIN_PLEDGE_MICRO_ALGOS, oracle),
        /campaign has not started yet/u,
        { accounts: [backer.addr.toString(), stack.vault.address], campaignBox: campaign.appId },
      )

      const latestTimestamp = async (): Promise<bigint> => {
        const currentStatus = await stack.algorand.client.algod.status().do()
        const currentBlock = await stack.algorand.client.algod.block(currentStatus.lastRound).headerOnly(true).do()
        return currentBlock.block.header.timestamp
      }
      const startsAt = asBigInt(await campaign.appClient.state.global.getValue('startsAt'))
      await advanceTime(fixture, Number(startsAt - (await latestTimestamp())))
      expect(await latestTimestamp()).toStrictEqual(startsAt)
      const txid = await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), MIN_PLEDGE_MICRO_ALGOS, oracle)
      await spendCampaign(
        stack,
        campaign.appClient,
        campaign.appId,
        backer.addr.toString(),
        0,
        MIN_PLEDGE_MICRO_ALGOS,
        txid,
        'cancelPledge(uint64,uint64,byte[32],byte[])void',
        oracle,
      )

      await deleteCampaign(stack, campaign.appId, creator.addr.toString(), { vaultBoxRelease: true })
      await expect(stack.algorand.app.getById(campaign.appId)).rejects.toThrow()
      expect(await isRegistered(stack.registry.client, campaign.appId, stack.ownerAddress)).toStrictEqual(false)
    },
  )

  test(
    'CON-018 creator aborts a funded open campaign early, backer refunds from vault, creator deletes',
    { tags: ['smoke', 'happy', 'always'] },
    async () => {
      const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const campaign = await deployCampaign(stack, creator.addr.toString(), { goal: DEFAULT_GOAL })
      const oracle = new ClaimTreeOracle()

      const txid = await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), DEFAULT_GOAL, oracle)
      await abortCampaign(stack, campaign.appId, creator.addr.toString())

      expect((await campaignState(campaign.appClient)).status).toStrictEqual(CAMPAIGN_STATUS_FAILED)
      const box = await campaignBox(stack.vault.client, campaign.appId)
      expect(box.status).toStrictEqual(2)
      expect(box.settledAt).toBeGreaterThan(0n)

      await spendVault(stack, campaign.appId, backer.addr.toString(), 0, DEFAULT_GOAL, txid, oracle)
      await deleteCampaign(stack, campaign.appId, creator.addr.toString(), { vaultBoxRelease: true })

      await expect(stack.algorand.app.getById(campaign.appId)).rejects.toThrow()
      expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
      expect(await isRegistered(stack.registry.client, campaign.appId, stack.ownerAddress)).toStrictEqual(false)

      // Aborting when all pledges were cancelled (paidIn === paidOut) deletes the vault box immediately.
      const cancelled = await deployCampaign(stack, creator.addr.toString())
      const cancelledOracle = new ClaimTreeOracle()
      const cancelledTx = await pledge(
        stack,
        cancelled.appClient,
        cancelled.appId,
        backer.addr.toString(),
        MIN_PLEDGE_MICRO_ALGOS,
        cancelledOracle,
      )
      await spendCampaign(
        stack,
        cancelled.appClient,
        cancelled.appId,
        backer.addr.toString(),
        0,
        MIN_PLEDGE_MICRO_ALGOS,
        cancelledTx,
        'cancelPledge(uint64,uint64,byte[32],byte[])void',
        cancelledOracle,
      )
      await abortCampaign(stack, cancelled.appId, creator.addr.toString())
      expect(await campaignBoxExists(stack.vault.client, cancelled.appId)).toStrictEqual(false)
      await deleteCampaign(stack, cancelled.appId, creator.addr.toString())

      // Deleting while a pledge is still owed preserves the Failed box so the backer can refund from the vault.
      const preserved = await deployCampaign(stack, creator.addr.toString(), { goal: DEFAULT_GOAL })
      const preservedOracle = new ClaimTreeOracle()
      const preservedTxid = await pledge(stack, preserved.appClient, preserved.appId, backer.addr.toString(), DEFAULT_GOAL, preservedOracle)
      await abortCampaign(stack, preserved.appId, creator.addr.toString())
      const boxBeforeDelete = await campaignBox(stack.vault.client, preserved.appId)
      expect(boxBeforeDelete.status).toStrictEqual(2)

      await deleteCampaign(stack, preserved.appId, creator.addr.toString())
      await expect(stack.algorand.app.getById(preserved.appId)).rejects.toThrow()
      expect(await isRegistered(stack.registry.client, preserved.appId, stack.ownerAddress)).toStrictEqual(false)
      expect(await campaignBox(stack.vault.client, preserved.appId)).toStrictEqual(boxBeforeDelete)

      await spendVault(stack, preserved.appId, backer.addr.toString(), 0, DEFAULT_GOAL, preservedTxid, preservedOracle)
      expect((await campaignBox(stack.vault.client, preserved.appId)).paidOut).toStrictEqual(DEFAULT_GOAL)
    },
  )

  test(
    'CON-019 a capped campaign rejects pledges above hardCap, allows cancel and re-pledge, and claims after deadline',
    { tags: ['smoke', 'happy', 'always'] },
    async () => {
      const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const cap = DEFAULT_GOAL + 2n * MICRO_ALGOS_PER_ALGO
      const campaign = await deployCampaign(stack, creator.addr.toString(), {
        goal: DEFAULT_GOAL,
        deadlineOffset: 2 * SECONDS_PER_DAY,
        hardCap: cap,
      })
      const oracle = new ClaimTreeOracle()

      const txA = await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), DEFAULT_GOAL, oracle)
      await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)
      expect((await campaignState(campaign.appClient)).raised).toStrictEqual(cap)

      await expectSendRejected(
        stack,
        campaign.appId,
        () => pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), MIN_PLEDGE_MICRO_ALGOS, oracle),
        /pledge exceeds hard cap/u,
        { accounts: [backer.addr.toString(), stack.vault.address], campaignBox: campaign.appId },
      )

      // Standard deadline lifecycle: claim before deadline still rejects; after deadline creator claims full cap.
      await expectSendRejected(
        stack,
        campaign.appId,
        () => claimCampaign(stack, campaign.appId, creator.addr.toString()),
        /deadline has not passed/u,
        { accounts: [creator.addr.toString(), stack.vault.address], campaignBox: campaign.appId },
      )

      await spendCampaign(
        stack,
        campaign.appClient,
        campaign.appId,
        backer.addr.toString(),
        0,
        DEFAULT_GOAL,
        txA,
        'cancelPledge(uint64,uint64,byte[32],byte[])void',
        oracle,
      )
      await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), DEFAULT_GOAL, oracle)
      expect((await campaignState(campaign.appClient)).raised).toStrictEqual(cap)

      await advanceTime(fixture, 2 * SECONDS_PER_DAY)
      await claimCampaign(stack, campaign.appId, creator.addr.toString())
      await deleteCampaign(stack, campaign.appId, creator.addr.toString(), { vaultBoxRelease: true })
      await expect(stack.algorand.app.getById(campaign.appId)).rejects.toThrow()
    },
  )
})
