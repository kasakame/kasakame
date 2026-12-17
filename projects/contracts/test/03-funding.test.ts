import { microAlgos } from '@algorandfoundation/algokit-utils'
import { algorandFixture } from '@algorandfoundation/algokit-utils/testing'
import type { AppClient } from '@algorandfoundation/algokit-utils/types/app-client'
import {
  CLAIM_FEE_MICRO_ALGOS,
  FEE_MICRO_ALGOS,
  MICRO_ALGOS_PER_ALGO,
  MIN_REFUND_WINDOW_SECONDS,
  SECONDS_PER_DAY,
  VAULT_BOX_MBR_MICRO_ALGOS,
} from '@kasakame/constants'
import { advanceTime, concatHex, vaultBoxRef } from '@kasakame/utils/testing'
import type { Account } from 'algosdk'
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { ContractStack } from './utils'
import {
  ClaimTreeOracle,
  actorSnapshot,
  campaignBox,
  campaignBoxExists,
  campaignState,
  claimCampaign,
  deleteCampaign,
  deployCampaign,
  deployStack,
  expectActorDeltas,
  expectSendRejected,
  pledge,
  spendCampaign,
  spendExtraFee,
  spendVault,
} from './utils'

interface CampaignFixture {
  appClient: AppClient
  appId: bigint
}

/**
 * 03 - funding outcomes: failed refunds and sweep, successful claim and delete; standalone tests can run alone.
 */
describe('03 funding outcomes', () => {
  const fixture = algorandFixture()
  let stack: ContractStack

  beforeAll(async () => {
    stack = await deployStack(fixture)
  })

  describe('failed campaign lifecycle', { tags: ['happy', 'chain'] }, () => {
    let broken = false
    let creator: Account
    let backerA: Account
    let backerB: Account
    let backerC: Account
    let campaign: CampaignFixture
    let oracle: ClaimTreeOracle
    let txA: string
    let txB: string

    beforeEach((ctx) => {
      ctx.skip(broken, 'a previous failed-campaign step failed')
    })

    afterEach((ctx) => {
      ctx.onTestFailed(() => {
        broken = true
      })
    })

    test('CON-020 create campaign F', async () => {
      creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      campaign = await deployCampaign(stack, creator.addr.toString())
      oracle = new ClaimTreeOracle()
      expect((await campaignState(campaign.appClient)).n).toStrictEqual(0n)
    })

    test('CON-021 three backers pledge below the goal', async () => {
      backerA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      backerB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      backerC = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })

      txA = await pledge(stack, campaign.appClient, campaign.appId, backerA.addr.toString(), 3n * MICRO_ALGOS_PER_ALGO, oracle)
      txB = await pledge(stack, campaign.appClient, campaign.appId, backerB.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, oracle)
      await pledge(stack, campaign.appClient, campaign.appId, backerC.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)

      const state = await campaignState(campaign.appClient)
      expect(state.n).toStrictEqual(3n)
      expect(state.raised).toStrictEqual(6n * MICRO_ALGOS_PER_ALGO)
    })

    test('CON-022 advance and refund one backer through the campaign', async () => {
      await advanceTime(fixture, SECONDS_PER_DAY)
      await spendCampaign(
        stack,
        campaign.appClient,
        campaign.appId,
        backerA.addr.toString(),
        0,
        3n * MICRO_ALGOS_PER_ALGO,
        txA,
        'refund(uint64,uint64,byte[32],byte[])void',
        oracle,
      )
      expect((await campaignState(campaign.appClient)).raised).toStrictEqual(3n * MICRO_ALGOS_PER_ALGO)
    })

    test('CON-023 delete the failed campaign', async () => {
      await deleteCampaign(stack, campaign.appId, creator.addr.toString())
      const box = await campaignBox(stack.vault.client, campaign.appId)
      expect(box.status).toStrictEqual(2)
      expect(box.n).toStrictEqual(3n)
      await expect(stack.algorand.app.getById(campaign.appId)).rejects.toThrow()
    })

    test('CON-024 refund another backer through the vault after delete', async () => {
      await spendVault(stack, campaign.appId, backerB.addr.toString(), 1, 1n * MICRO_ALGOS_PER_ALGO, txB, oracle)
      const box = await campaignBox(stack.vault.client, campaign.appId)
      expect(box.paidOut).toStrictEqual(4n * MICRO_ALGOS_PER_ALGO)
    })

    test('CON-025 reject early finalize, then sweep the residual', async () => {
      await expect(
        stack.vault.client.send.call({
          method: 'finalize(uint64)void',
          args: [campaign.appId],
          sender: backerA.addr,
          extraFee: microAlgos(FEE_MICRO_ALGOS),
          suppressLog: true,
        }),
      ).rejects.toThrow(/refund window still open/u)

      const before = await actorSnapshot(stack.algorand, [stack.sweeperAddress, stack.vault.address])
      await advanceTime(fixture, MIN_REFUND_WINDOW_SECONDS + 4_000)
      await stack.vault.client.send.call({
        method: 'finalize(uint64)void',
        args: [campaign.appId],
        sender: backerA.addr,
        extraFee: microAlgos(FEE_MICRO_ALGOS),
        suppressLog: true,
      })

      expectActorDeltas(before, await actorSnapshot(stack.algorand, [stack.sweeperAddress, stack.vault.address]), {
        [stack.sweeperAddress]: { balance: 2n * MICRO_ALGOS_PER_ALGO },
        [stack.vault.address]: { minBalance: -VAULT_BOX_MBR_MICRO_ALGOS },
      })
      expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
    })
  })

  describe('successful campaign lifecycle', { tags: ['happy', 'chain'] }, () => {
    let broken = false
    let creator: Account
    let backerA: Account
    let backerB: Account
    let campaign: CampaignFixture
    let oracle: ClaimTreeOracle

    beforeEach((ctx) => {
      ctx.skip(broken, 'a previous successful-campaign step failed')
    })

    afterEach((ctx) => {
      ctx.onTestFailed(() => {
        broken = true
      })
    })

    test('CON-030 create campaign S with a 3 ALGO goal', async () => {
      creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      campaign = await deployCampaign(stack, creator.addr.toString(), { goal: 3n * MICRO_ALGOS_PER_ALGO })
      oracle = new ClaimTreeOracle()
      expect((await campaignState(campaign.appClient)).n).toStrictEqual(0n)
    })

    test('CON-031 fund the campaign to its goal', async () => {
      backerA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      backerB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      await pledge(stack, campaign.appClient, campaign.appId, backerA.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)
      await pledge(stack, campaign.appClient, campaign.appId, backerB.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, oracle)

      const state = await campaignState(campaign.appClient)
      expect(state.n).toStrictEqual(2n)
      expect(state.raised).toStrictEqual(3n * MICRO_ALGOS_PER_ALGO)
    })

    test('CON-032 advance and claim', async () => {
      const creatorAddr = creator.addr.toString()
      const before = await actorSnapshot(stack.algorand, [creatorAddr])
      await advanceTime(fixture, SECONDS_PER_DAY)
      await claimCampaign(stack, campaign.appId, creatorAddr)

      expectActorDeltas(before, await actorSnapshot(stack.algorand, [creatorAddr]), {
        [creatorAddr]: { balance: 3n * MICRO_ALGOS_PER_ALGO - CLAIM_FEE_MICRO_ALGOS },
      })
      const box = await campaignBox(stack.vault.client, campaign.appId)
      expect(box.status).toStrictEqual(3)
      expect(box.paidOut).toStrictEqual(box.paidIn)
    })

    test('CON-033 delete the claimed campaign and release its box', async () => {
      await deleteCampaign(stack, campaign.appId, creator.addr.toString(), { vaultBoxRelease: true })
      await expect(stack.algorand.app.getById(campaign.appId)).rejects.toThrow()
      expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
    })
  })

  test('CON-040 standalone failed campaign workflow', { tags: ['happy', 'always'] }, async () => {
    const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backerA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backerB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const campaign = await deployCampaign(stack, creator.addr.toString())
    const oracle = new ClaimTreeOracle()

    const txA = await pledge(stack, campaign.appClient, campaign.appId, backerA.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)
    const txB = await pledge(stack, campaign.appClient, campaign.appId, backerB.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, oracle)
    await advanceTime(fixture, SECONDS_PER_DAY)
    await spendCampaign(
      stack,
      campaign.appClient,
      campaign.appId,
      backerA.addr.toString(),
      0,
      2n * MICRO_ALGOS_PER_ALGO,
      txA,
      'refund(uint64,uint64,byte[32],byte[])void',
      oracle,
    )
    await deleteCampaign(stack, campaign.appId, creator.addr.toString())
    await spendVault(stack, campaign.appId, backerB.addr.toString(), 1, 1n * MICRO_ALGOS_PER_ALGO, txB, oracle)

    await advanceTime(fixture, 4_000)
    await stack.vault.client.send.call({
      method: 'finalize(uint64)void',
      args: [campaign.appId],
      sender: backerA.addr,
      extraFee: microAlgos(FEE_MICRO_ALGOS),
      suppressLog: true,
    })
    expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
  })

  test('CON-041 standalone successful claim workflow', { tags: ['happy', 'always'] }, async () => {
    const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const campaign = await deployCampaign(stack, creator.addr.toString(), { goal: 2n * MICRO_ALGOS_PER_ALGO })
    const oracle = new ClaimTreeOracle()

    await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)
    await advanceTime(fixture, SECONDS_PER_DAY)
    await claimCampaign(stack, campaign.appId, creator.addr.toString())
    await deleteCampaign(stack, campaign.appId, creator.addr.toString(), { vaultBoxRelease: true })

    await expect(stack.algorand.app.getById(campaign.appId)).rejects.toThrow()
    expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
  })

  test('CON-042 settleOpen, vault refund, and zero-residual finalize', { tags: ['happy', 'always'] }, async () => {
    const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const stranger = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const campaign = await deployCampaign(stack, creator.addr.toString())
    const oracle = new ClaimTreeOracle()
    const txid = await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)
    await advanceTime(fixture, SECONDS_PER_DAY)

    const vaultBeforeSettle = await actorSnapshot(stack.algorand, [stack.vault.address])
    await stack.vault.client.send.call({
      method: 'settleOpen(uint64)void',
      args: [campaign.appId],
      sender: stranger.addr,
      appReferences: [campaign.appId],
      suppressLog: true,
    })
    expect((await campaignBox(stack.vault.client, campaign.appId)).status).toStrictEqual(2)
    expectActorDeltas(vaultBeforeSettle, await actorSnapshot(stack.algorand, [stack.vault.address]), {
      [stack.vault.address]: { minBalance: 0n },
    })

    await spendVault(stack, campaign.appId, backer.addr.toString(), 0, 2n * MICRO_ALGOS_PER_ALGO, txid, oracle)

    const dup = oracle.path(0)
    const blob = concatHex([...dup.siblings, ...(dup.top === null ? [] : [dup.top]), ...dup.lower])
    await expectSendRejected(
      stack,
      stack.vault.appId,
      () =>
        stack.vault.client.send.call({
          method: 'refund(uint64,uint64,uint64,byte[32],byte[])void',
          args: [campaign.appId, 0n, 2n * MICRO_ALGOS_PER_ALGO, Buffer.from(txid, 'hex'), blob],
          sender: backer.addr,
          boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
          extraFee: microAlgos(3n * FEE_MICRO_ALGOS),
          suppressLog: true,
        }),
      /proof does not match root/u,
      { accounts: [backer.addr.toString(), stack.vault.address], campaignBox: campaign.appId },
    )

    const vaultBeforeFinalize = await actorSnapshot(stack.algorand, [stack.vault.address])
    await stack.vault.client.send.call({
      method: 'finalize(uint64)void',
      args: [campaign.appId],
      sender: backer.addr,
      suppressLog: true,
    })
    expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
    expectActorDeltas(vaultBeforeFinalize, await actorSnapshot(stack.algorand, [stack.vault.address]), {
      [stack.vault.address]: { minBalance: -VAULT_BOX_MBR_MICRO_ALGOS },
    })
  })

  test('CON-043 settleOpen makes the campaign refund path reject', { tags: ['bad', 'always'] }, async () => {
    const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const stranger = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const campaign = await deployCampaign(stack, creator.addr.toString())
    const oracle = new ClaimTreeOracle()
    const txid = await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)
    await advanceTime(fixture, SECONDS_PER_DAY)
    await stack.vault.client.send.call({
      method: 'settleOpen(uint64)void',
      args: [campaign.appId],
      sender: stranger.addr,
      appReferences: [campaign.appId],
      suppressLog: true,
    })

    const path = oracle.path(0)
    const blob = concatHex([...path.siblings, ...(path.top === null ? [] : [path.top]), ...path.lower])
    await expectSendRejected(
      stack,
      campaign.appId,
      () =>
        campaign.appClient.send.call({
          method: 'refund(uint64,uint64,byte[32],byte[])void',
          args: [0n, 2n * MICRO_ALGOS_PER_ALGO, Buffer.from(txid, 'hex'), blob],
          sender: backer.addr,
          appReferences: [stack.vault.appId],
          boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
          extraFee: microAlgos(spendExtraFee(path, 2)),
          suppressLog: true,
        }),
      /campaign is not open/u,
      { accounts: [backer.addr.toString()], campaignBox: campaign.appId },
    )
  })

  test('CON-044 releaseClaimed recovers a claimed box permissionlessly', { tags: ['happy', 'always'] }, async () => {
    const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const stranger = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const campaign = await deployCampaign(stack, creator.addr.toString(), { goal: 2n * MICRO_ALGOS_PER_ALGO })
    const oracle = new ClaimTreeOracle()
    await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)
    await advanceTime(fixture, SECONDS_PER_DAY)
    await claimCampaign(stack, campaign.appId, creator.addr.toString())
    const box = await campaignBox(stack.vault.client, campaign.appId)
    expect(box.status).toStrictEqual(3)
    expect(box.paidIn).toStrictEqual(box.paidOut)

    const vaultBeforeRelease = await actorSnapshot(stack.algorand, [stack.vault.address])
    await stack.vault.client.send.call({
      method: 'releaseClaimed(uint64)void',
      args: [campaign.appId],
      sender: stranger.addr,
      boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
      suppressLog: true,
    })
    expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
    expectActorDeltas(vaultBeforeRelease, await actorSnapshot(stack.algorand, [stack.vault.address]), {
      [stack.vault.address]: { minBalance: -VAULT_BOX_MBR_MICRO_ALGOS },
    })

    await deleteCampaign(stack, campaign.appId, creator.addr.toString())
    await expect(stack.algorand.app.getById(campaign.appId)).rejects.toThrow()
  })

  test(
    'CON-045 exact settledAt + refundWindow boundary allows refund and rejects finalize until +1s',
    { tags: ['happy', 'bad', 'always'] },
    async () => {
      const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const backerA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const backerB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const sweeper = await fixture.context.generateAccount({ initialFunds: (10).algo(), suppressLog: true })
      const campaign = await deployCampaign(stack, creator.addr.toString())
      const oracle = new ClaimTreeOracle()

      const txA = await pledge(stack, campaign.appClient, campaign.appId, backerA.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)
      const txB = await pledge(stack, campaign.appClient, campaign.appId, backerB.addr.toString(), 3n * MICRO_ALGOS_PER_ALGO, oracle)
      await advanceTime(fixture, SECONDS_PER_DAY)
      await deleteCampaign(stack, campaign.appId, creator.addr.toString())

      const latestTimestamp = async (): Promise<bigint> => {
        const currentStatus = await stack.algorand.client.algod.status().do()
        const currentBlock = await stack.algorand.client.algod.block(currentStatus.lastRound).headerOnly(true).do()
        return currentBlock.block.header.timestamp
      }

      const settled = await campaignBox(stack.vault.client, campaign.appId)
      const boundary = settled.settledAt + BigInt(MIN_REFUND_WINDOW_SECONDS)
      const delta = Number(boundary - (await latestTimestamp()))
      await advanceTime(fixture, delta)
      expect(await latestTimestamp()).toStrictEqual(boundary)

      // At latestTimestamp === settledAt + refundWindow: finalize rejects, refund succeeds.
      await expectSendRejected(
        stack,
        stack.vault.appId,
        () =>
          stack.vault.client.send.call({
            method: 'finalize(uint64)void',
            args: [campaign.appId],
            sender: sweeper.addr,
            boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
            extraFee: microAlgos(FEE_MICRO_ALGOS),
            suppressLog: true,
          }),
        /refund window still open/u,
        { accounts: [sweeper.addr.toString(), stack.sweeperAddress], campaignBox: campaign.appId },
      )
      await spendVault(stack, campaign.appId, backerA.addr.toString(), 0, 2n * MICRO_ALGOS_PER_ALGO, txA, oracle)

      // At latestTimestamp === settledAt + refundWindow + 1: refund rejects, finalize sweeps residual.
      await advanceTime(fixture, 1)
      expect(await latestTimestamp()).toStrictEqual(boundary + 1n)
      const pathB = oracle.path(1)
      const blobB = concatHex([...pathB.siblings, ...(pathB.top === null ? [] : [pathB.top]), ...pathB.lower])
      await expectSendRejected(
        stack,
        stack.vault.appId,
        () =>
          stack.vault.client.send.call({
            method: 'refund(uint64,uint64,uint64,byte[32],byte[])void',
            args: [campaign.appId, 1n, 3n * MICRO_ALGOS_PER_ALGO, Buffer.from(txB, 'hex'), blobB],
            sender: backerB.addr,
            boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
            extraFee: microAlgos(spendExtraFee(pathB, 1)),
            suppressLog: true,
          }),
        /refund window closed/u,
        { accounts: [backerB.addr.toString(), stack.vault.address], campaignBox: campaign.appId },
      )

      const beforeFinalize = await actorSnapshot(stack.algorand, [stack.sweeperAddress, stack.vault.address])
      await stack.vault.client.send.call({
        method: 'finalize(uint64)void',
        args: [campaign.appId],
        sender: sweeper.addr,
        boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
        extraFee: microAlgos(FEE_MICRO_ALGOS),
        suppressLog: true,
      })
      expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
      expectActorDeltas(beforeFinalize, await actorSnapshot(stack.algorand, [stack.sweeperAddress, stack.vault.address]), {
        [stack.sweeperAddress]: { balance: 3n * MICRO_ALGOS_PER_ALGO },
        [stack.vault.address]: { balance: -3n * MICRO_ALGOS_PER_ALGO, minBalance: -VAULT_BOX_MBR_MICRO_ALGOS },
      })
    },
  )

  test(
    'CON-046 deleting a multi-pledge all-cancelled campaign releases vault box MBR directly',
    { tags: ['happy', 'always'] },
    async () => {
      const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const backerA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const backerB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const campaign = await deployCampaign(stack, creator.addr.toString())
      const oracle = new ClaimTreeOracle()

      const txA = await pledge(stack, campaign.appClient, campaign.appId, backerA.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)
      const txB = await pledge(stack, campaign.appClient, campaign.appId, backerB.addr.toString(), MICRO_ALGOS_PER_ALGO, oracle)
      await spendCampaign(
        stack,
        campaign.appClient,
        campaign.appId,
        backerA.addr.toString(),
        0,
        2n * MICRO_ALGOS_PER_ALGO,
        txA,
        'cancelPledge(uint64,uint64,byte[32],byte[])void',
        oracle,
      )
      await spendCampaign(
        stack,
        campaign.appClient,
        campaign.appId,
        backerB.addr.toString(),
        1,
        MICRO_ALGOS_PER_ALGO,
        txB,
        'cancelPledge(uint64,uint64,byte[32],byte[])void',
        oracle,
      )

      const state = await campaignState(campaign.appClient)
      expect(state.n).toStrictEqual(2n)
      expect(state.raised).toStrictEqual(0n)
      expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(true)

      await deleteCampaign(stack, campaign.appId, creator.addr.toString(), { vaultBoxRelease: true })
      expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
      await expectSendRejected(
        stack,
        stack.vault.appId,
        () =>
          stack.vault.client.send.call({
            method: 'finalize(uint64)void',
            args: [campaign.appId],
            sender: creator.addr,
            boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
            extraFee: microAlgos(FEE_MICRO_ALGOS),
            suppressLog: true,
          }),
        /unknown campaign/u,
        { accounts: [creator.addr.toString()] },
      )
    },
  )

  test(
    'CON-047 settleOpen deletes a zero-liability box immediately after all pledges are cancelled',
    { tags: ['happy', 'always'] },
    async () => {
      const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const stranger = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const campaign = await deployCampaign(stack, creator.addr.toString(), { goal: 10n * MICRO_ALGOS_PER_ALGO })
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
      await advanceTime(fixture, SECONDS_PER_DAY)

      const vaultBefore = await actorSnapshot(stack.algorand, [stack.vault.address])
      await stack.vault.client.send.call({
        method: 'settleOpen(uint64)void',
        args: [campaign.appId],
        sender: stranger.addr,
        appReferences: [campaign.appId],
        boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
        suppressLog: true,
      })
      expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
      expectActorDeltas(vaultBefore, await actorSnapshot(stack.algorand, [stack.vault.address]), {
        [stack.vault.address]: { minBalance: -VAULT_BOX_MBR_MICRO_ALGOS },
      })

      await deleteCampaign(stack, campaign.appId, creator.addr.toString())
      await expect(stack.algorand.app.getById(campaign.appId)).rejects.toThrow()
    },
  )
})
