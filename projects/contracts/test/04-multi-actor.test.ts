import { algorandFixture } from '@algorandfoundation/algokit-utils/testing'
import type { AppClient } from '@algorandfoundation/algokit-utils/types/app-client'
import {
  ACCOUNT_BASE_MICRO_ALGOS,
  MICRO_ALGOS_PER_ALGO,
  PLATFORM_STORAGE_RESERVE_MICRO_ALGOS,
  SECONDS_PER_DAY,
  VAULT_BOX_MBR_MICRO_ALGOS,
} from '@kasakame/constants'
import { advanceTime, balanceOf, minBalanceOf } from '@kasakame/utils/testing'
import type { Account } from 'algosdk'
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { ContractStack } from './utils'
import {
  ClaimTreeOracle,
  campaignBox,
  campaignBoxExists,
  campaignState,
  deployCampaign,
  deployStack,
  isRegistered,
  pledge,
  spendCampaign,
} from './utils'
import { scaleConfig } from './utils/scale'
import { runSequence } from './utils/sequence'

const scale = scaleConfig('normal')

interface CampaignFixture {
  appClient: AppClient
  appId: bigint
}

function at<T>(items: T[], index: number): T {
  const item = items[index]
  if (item === undefined) throw new Error(`missing item at index ${index.toString()}`)
  return item
}

/**
 * 04 - multiple actors and campaigns: ten creators, shared backers, and isolation of the vault pool.
 */
describe('04 multiple actors and campaigns', () => {
  const fixture = algorandFixture()
  let stack: ContractStack

  beforeAll(async () => {
    stack = await deployStack(fixture)
  })

  describe('ten campaigns by ten creators', { tags: ['happy', 'chain'] }, () => {
    const creators: Account[] = []
    const backers: Account[] = []
    const campaigns: CampaignFixture[] = []
    const oracles: ClaimTreeOracle[] = []
    const campaign0Txids: string[] = []
    let broken = false

    beforeEach((ctx) => {
      ctx.skip(broken, 'a previous multi-actor step failed')
    })

    afterEach((ctx) => {
      ctx.onTestFailed(() => {
        broken = true
      })
    })

    test(`CON-050 create ${scale.campaigns.toString()} campaigns by ${scale.creators.toString()} creators`, async () => {
      expect(scale.campaigns).toBeGreaterThanOrEqual(3)
      for (let i = 0; i < scale.creators; i++) {
        creators.push(await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true }))
      }
      for (let i = 0; i < scale.campaigns; i++) {
        const creator = at(creators, i % creators.length)
        const campaign = await deployCampaign(stack, creator.addr.toString())
        const oracle = new ClaimTreeOracle(`multi-${i.toString()}-`)

        expect((await campaignState(campaign.appClient)).n).toStrictEqual(0n)
        expect((await campaignState(campaign.appClient)).raised).toStrictEqual(0n)
        expect(await isRegistered(stack.registry.client, campaign.appId, stack.ownerAddress)).toStrictEqual(true)

        campaigns.push(campaign)
        oracles.push(oracle)
      }
      expect(new Set(campaigns.map((campaign) => campaign.appId.toString())).size).toStrictEqual(scale.campaigns)
    })

    test(`CON-051 ${scale.backers.toString()} backers pledge to campaign 0`, async () => {
      for (let i = 0; i < scale.backers; i++) {
        const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
        backers.push(backer)
        campaign0Txids.push(
          await pledge(
            stack,
            at(campaigns, 0).appClient,
            at(campaigns, 0).appId,
            backer.addr.toString(),
            1n * MICRO_ALGOS_PER_ALGO,
            at(oracles, 0),
          ),
        )
      }

      const state = await campaignState(at(campaigns, 0).appClient)
      expect(state.n).toStrictEqual(BigInt(scale.backers))
      expect(state.raised).toStrictEqual(BigInt(scale.backers) * MICRO_ALGOS_PER_ALGO)
    })

    test('CON-052 one backer pledges to several campaigns', async () => {
      const backer = at(backers, backers.length - 1)
      await pledge(
        stack,
        at(campaigns, 1).appClient,
        at(campaigns, 1).appId,
        backer.addr.toString(),
        2n * MICRO_ALGOS_PER_ALGO,
        at(oracles, 1),
      )
      await pledge(
        stack,
        at(campaigns, 2).appClient,
        at(campaigns, 2).appId,
        backer.addr.toString(),
        1n * MICRO_ALGOS_PER_ALGO,
        at(oracles, 2),
      )

      expect((await campaignState(at(campaigns, 1).appClient)).raised).toStrictEqual(2n * MICRO_ALGOS_PER_ALGO)
      expect((await campaignState(at(campaigns, 2).appClient)).raised).toStrictEqual(1n * MICRO_ALGOS_PER_ALGO)
    })

    test('CON-053 a creator backs another campaign', async () => {
      await pledge(
        stack,
        at(campaigns, 1).appClient,
        at(campaigns, 1).appId,
        at(creators, 0).addr.toString(),
        1n * MICRO_ALGOS_PER_ALGO,
        at(oracles, 1),
      )

      expect((await campaignState(at(campaigns, 0).appClient)).raised).toStrictEqual(BigInt(scale.backers) * MICRO_ALGOS_PER_ALGO)
      expect((await campaignState(at(campaigns, 1).appClient)).n).toStrictEqual(2n)
      expect((await campaignState(at(campaigns, 1).appClient)).raised).toStrictEqual(3n * MICRO_ALGOS_PER_ALGO)
    })

    test('CON-054 drain campaign 0 without touching the others', async () => {
      await advanceTime(fixture, SECONDS_PER_DAY)
      for (let i = 0; i < backers.length; i++) {
        await spendCampaign(
          stack,
          at(campaigns, 0).appClient,
          at(campaigns, 0).appId,
          at(backers, i).addr.toString(),
          i,
          1n * MICRO_ALGOS_PER_ALGO,
          at(campaign0Txids, i),
          'refund(uint64,uint64,byte[],byte[])void',
          at(oracles, 0),
        )
      }

      const drained = await campaignState(at(campaigns, 0).appClient)
      expect(drained.n).toStrictEqual(BigInt(scale.backers))
      expect(drained.raised).toStrictEqual(0n)
      expect((await campaignState(at(campaigns, 1).appClient)).raised).toStrictEqual(3n * MICRO_ALGOS_PER_ALGO)
      expect((await campaignState(at(campaigns, 2).appClient)).raised).toStrictEqual(1n * MICRO_ALGOS_PER_ALGO)

      const box0 = await campaignBox(stack.vault.client, at(campaigns, 0).appId)
      const box1 = await campaignBox(stack.vault.client, at(campaigns, 1).appId)
      const box2 = await campaignBox(stack.vault.client, at(campaigns, 2).appId)
      expect(box0.paidIn).toStrictEqual(BigInt(scale.backers) * MICRO_ALGOS_PER_ALGO)
      expect(box0.paidOut).toStrictEqual(BigInt(scale.backers) * MICRO_ALGOS_PER_ALGO)
      expect(box1.paidIn).toStrictEqual(3n * MICRO_ALGOS_PER_ALGO)
      expect(box1.paidOut).toStrictEqual(0n)
      expect(box2.paidIn).toStrictEqual(1n * MICRO_ALGOS_PER_ALGO)
      expect(box2.paidOut).toStrictEqual(0n)
    })

    test('CON-055 vault pool holds only the live pledges', async () => {
      expect(await balanceOf(stack.algorand, stack.vault.address)).toStrictEqual(
        PLATFORM_STORAGE_RESERVE_MICRO_ALGOS + 4n * MICRO_ALGOS_PER_ALGO,
      )
      expect(await minBalanceOf(stack.algorand, stack.vault.address)).toStrictEqual(
        ACCOUNT_BASE_MICRO_ALGOS + 3n * VAULT_BOX_MBR_MICRO_ALGOS,
      )
    })
  })

  test('CON-060 creators can back each other', { tags: ['happy', 'always'] }, async () => {
    const creatorA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const creatorB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const campaignA = await deployCampaign(stack, creatorA.addr.toString())
    const campaignB = await deployCampaign(stack, creatorB.addr.toString())
    const oracleA = new ClaimTreeOracle('cross-a-')
    const oracleB = new ClaimTreeOracle('cross-b-')

    await pledge(stack, campaignA.appClient, campaignA.appId, creatorB.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, oracleA)
    await pledge(stack, campaignB.appClient, campaignB.appId, creatorA.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, oracleB)

    expect((await campaignState(campaignA.appClient)).n).toStrictEqual(1n)
    expect((await campaignState(campaignA.appClient)).raised).toStrictEqual(1n * MICRO_ALGOS_PER_ALGO)
    expect((await campaignState(campaignB.appClient)).n).toStrictEqual(1n)
    expect((await campaignState(campaignB.appClient)).raised).toStrictEqual(1n * MICRO_ALGOS_PER_ALGO)
  })

  test('CON-061 refunding one campaign leaves the other untouched', { tags: ['happy', 'always'] }, async () => {
    const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const campaignA = await deployCampaign(stack, creator.addr.toString())
    const campaignB = await deployCampaign(stack, creator.addr.toString())
    const oracleA = new ClaimTreeOracle('isolated-a-')
    const oracleB = new ClaimTreeOracle('isolated-b-')

    const txid = await pledge(stack, campaignA.appClient, campaignA.appId, backer.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracleA)
    await advanceTime(fixture, SECONDS_PER_DAY)
    await spendCampaign(
      stack,
      campaignA.appClient,
      campaignA.appId,
      backer.addr.toString(),
      0,
      2n * MICRO_ALGOS_PER_ALGO,
      txid,
      'refund(uint64,uint64,byte[],byte[])void',
      oracleA,
    )

    expect((await campaignState(campaignA.appClient)).raised).toStrictEqual(0n)
    expect((await campaignState(campaignB.appClient)).n).toStrictEqual(0n)
    expect((await campaignState(campaignB.appClient)).raised).toStrictEqual(0n)
    expect(await campaignBoxExists(stack.vault.client, campaignA.appId)).toStrictEqual(true)
    expect(await campaignBoxExists(stack.vault.client, campaignB.appId)).toStrictEqual(false)
    expect(oracleB.state().n).toStrictEqual(0)
  })

  test('CON-062 seeded pledge/cancel/refund/finalize sequence', { tags: ['scale', 'happy', 'always'] }, async () => {
    await runSequence(fixture, stack, scale, scale.seed)
  })
})
