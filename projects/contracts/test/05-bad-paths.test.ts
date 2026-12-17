import { microAlgos } from '@algorandfoundation/algokit-utils'
import { algorandFixture } from '@algorandfoundation/algokit-utils/testing'
import {
  ACCOUNT_BASE_MICRO_ALGOS,
  FEE_MICRO_ALGOS,
  MAX_PATH_ELEMENTS,
  MICRO_ALGOS_PER_ALGO,
  MIN_PLEDGE_MICRO_ALGOS,
  MIN_REFUND_WINDOW_SECONDS,
  PLATFORM_STORAGE_RESERVE_MICRO_ALGOS,
  REGISTER_DEPOSIT_MICRO_ALGOS,
  SECONDS_PER_DAY,
  VAULT_BOX_MBR_MICRO_ALGOS,
} from '@kasakame/constants'
import { advanceTime, appIdBytes, concatHex, vaultBoxRef } from '@kasakame/utils/testing'
import type { Account } from 'algosdk'
import { ABIMethod, OnApplicationComplete, decodeAddress, getApplicationAddress } from 'algosdk'
import { beforeAll, describe, expect, test } from 'vitest'
import type { CampaignFixture, ContractStack, CreditOptions, RegisterAttemptOptions } from './utils'
/* eslint-disable vitest/no-conditional-in-test -- the forged path follows the tree's popcount shape. */
import {
  ClaimTreeOracle,
  SELECTORS,
  abortCampaign,
  asBytes,
  attemptCampaignSpend,
  buildCreditGroup,
  buildPledgeGroup,
  buildRawDeleteGroup,
  buildRegisterGroup,
  buildUnregisterDeleteGroup,
  campaignBox,
  campaignBoxExists,
  campaignState,
  claimCampaign,
  createBadPathCampaign,
  deleteCampaign,
  deployCampaign,
  deployStack,
  expectRejected,
  expectSendRejected,
  failedBadPathCampaign,
  isRegistered,
  pledge,
  refundFromVault,
  settleOpen,
  spendCampaign,
  spendExtraFee,
} from './utils'

/** A test-only inner caller whose inner `[pay, Campaign.pledge]` group is rejected by the top-level guard. */
const INNER_CALLER_TEAL = `#pragma version 11
txn ApplicationID
bnz main
int 1
return
main:
txna ApplicationArgs 0
btoi
store 0
txna ApplicationArgs 1
btoi
store 1
txna ApplicationArgs 2
store 2
itxn_begin
int pay
itxn_field TypeEnum
load 2
itxn_field Receiver
load 1
itxn_field Amount
int 0
itxn_field Fee
itxn_next
int appl
itxn_field TypeEnum
load 0
itxn_field ApplicationID
pushbytes 0xa4030bd2
itxn_field ApplicationArgs
pushbytes 0x0000
itxn_field ApplicationArgs
int 0
itxn_field Fee
itxn_submit
int 1
return
`

describe('05 bad paths', () => {
  const fixture = algorandFixture()
  let stack: ContractStack

  beforeAll(async () => {
    // This suite leaves campaign boxes parked; fund enough reserve for every campaign it opens.
    stack = await deployStack(fixture, {
      fundVault: PLATFORM_STORAGE_RESERVE_MICRO_ALGOS + 10n * VAULT_BOX_MBR_MICRO_ALGOS,
    })
  })

  /**
   * The three official apps, with a sender allowed to attempt the call.
   *
   * @param campaign The campaign under test.
   * @returns The app/sender pairs.
   */
  const guardedApps = (campaign: CampaignFixture): { appId: bigint; sender: string }[] => [
    { appId: campaign.appId, sender: campaign.creator.addr.toString() },
    { appId: stack.vault.appId, sender: stack.ownerAddress },
    { appId: stack.registry.appId, sender: stack.ownerAddress },
  ]

  test('CON-100 creator cannot pledge to their own campaign', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const composer = await buildPledgeGroup(stack, campaign, campaign.creator.addr.toString(), { amount: 1n * MICRO_ALGOS_PER_ALGO }, [])
    await expectSendRejected(
      stack,
      campaign.appId,
      () => composer.send({ suppressLog: true }),
      /creator cannot pledge to their own campaign/u,
    )
  })

  test('CON-101 pledge payment must go to the vault', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const composer = await buildPledgeGroup(
      stack,
      campaign,
      backer.addr.toString(),
      { amount: 1n * MICRO_ALGOS_PER_ALGO, receiver: campaign.creator.addr.toString() },
      [],
    )
    await expectSendRejected(stack, campaign.appId, () => composer.send({ suppressLog: true }), /payment must be made to the vault/u)
  })

  test('CON-102 pledge payment sender must be the caller', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const composer = await buildPledgeGroup(
      stack,
      campaign,
      backer.addr.toString(),
      { amount: 1n * MICRO_ALGOS_PER_ALGO, sender: campaign.creator.addr.toString() },
      [],
    )
    await expectSendRejected(stack, campaign.appId, () => composer.send({ suppressLog: true }), /payment must come from the caller/u)
  })

  test('CON-103 zero pledge is rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const composer = await buildPledgeGroup(stack, campaign, backer.addr.toString(), { amount: 0n }, [])
    await expectSendRejected(stack, campaign.appId, () => composer.send({ suppressLog: true }), /pledge below minimum/u)
  })

  test('CON-104 pledge below the minimum is rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const composer = await buildPledgeGroup(stack, campaign, backer.addr.toString(), { amount: 1n }, [])
    await expectSendRejected(stack, campaign.appId, () => composer.send({ suppressLog: true }), /pledge below minimum/u)
  })

  test('CON-105 stale frontier after a real pledge is rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backerA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backerB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })

    await pledge(stack, campaign.appClient, campaign.appId, backerA.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)
    const staleFrontier = campaign.oracle
      .frontier()
      .peaks.map((peak) => (peak.startsWith('00') ? `01${peak.slice(2)}` : `00${peak.slice(2)}`))
    const composer = await buildPledgeGroup(stack, campaign, backerB.addr.toString(), { amount: 1n * MICRO_ALGOS_PER_ALGO }, staleFrontier)
    await expectSendRejected(stack, campaign.appId, () => composer.send({ suppressLog: true }), /stale or forged frontier/u)
  })

  test('CON-106 pledge without the matching credit is rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const composer = await buildPledgeGroup(stack, campaign, backer.addr.toString(), { amount: 1n * MICRO_ALGOS_PER_ALGO }, [], false)
    await expectSendRejected(stack, campaign.appId, () => composer.send({ suppressLog: true }), /credit must follow pledge/u)
    expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
  })

  test('CON-107 unregistered campaign cannot be credited', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack, { register: false })
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const composer = await buildPledgeGroup(stack, campaign, backer.addr.toString(), { amount: 1n * MICRO_ALGOS_PER_ALGO }, [])
    await expectSendRejected(stack, campaign.appId, () => composer.send({ suppressLog: true }), /campaign not registered/u)
    expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
  })

  test('CON-108 cancel after the deadline is rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const txid = await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)
    const path = campaign.oracle.path(0)
    await advanceTime(fixture, SECONDS_PER_DAY)

    await expectSendRejected(
      stack,
      campaign.appId,
      () =>
        attemptCampaignSpend(
          stack,
          campaign,
          backer,
          0,
          1n * MICRO_ALGOS_PER_ALGO,
          txid,
          path,
          'cancelPledge(uint64,uint64,byte[32],byte[])void',
        ),
      /pledging is closed/u,
      { accounts: [backer.addr.toString()], campaignBox: campaign.appId },
    )
  })

  test('CON-130 final-day cancel that would drop the goal is rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack, { goal: 2n * MICRO_ALGOS_PER_ALGO, deadlineOffset: 2 * SECONDS_PER_DAY })
    const backerA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backerB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const txidA = await pledge(
      stack,
      campaign.appClient,
      campaign.appId,
      backerA.addr.toString(),
      1n * MICRO_ALGOS_PER_ALGO,
      campaign.oracle,
    )
    await pledge(stack, campaign.appClient, campaign.appId, backerB.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)
    await advanceTime(fixture, SECONDS_PER_DAY + 60)

    const path = campaign.oracle.path(0)
    await expectSendRejected(
      stack,
      campaign.appId,
      () =>
        attemptCampaignSpend(
          stack,
          campaign,
          backerA,
          0,
          1n * MICRO_ALGOS_PER_ALGO,
          txidA,
          path,
          'cancelPledge(uint64,uint64,byte[32],byte[])void',
        ),
      /cancel would drop below goal in the final day/u,
      { accounts: [backerA.addr.toString()], campaignBox: campaign.appId },
    )
    expect((await campaignState(campaign.appClient)).raised).toStrictEqual(2n * MICRO_ALGOS_PER_ALGO)
  })

  test('CON-131 final-day cancel that keeps the goal is allowed', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack, { goal: 1n * MICRO_ALGOS_PER_ALGO, deadlineOffset: 2 * SECONDS_PER_DAY })
    const backerA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backerB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const txidA = await pledge(
      stack,
      campaign.appClient,
      campaign.appId,
      backerA.addr.toString(),
      1n * MICRO_ALGOS_PER_ALGO,
      campaign.oracle,
    )
    await pledge(stack, campaign.appClient, campaign.appId, backerB.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)
    await advanceTime(fixture, SECONDS_PER_DAY + 60)

    await spendCampaign(
      stack,
      campaign.appClient,
      campaign.appId,
      backerA.addr.toString(),
      0,
      1n * MICRO_ALGOS_PER_ALGO,
      txidA,
      'cancelPledge(uint64,uint64,byte[32],byte[])void',
      campaign.oracle,
    )
    expect((await campaignState(campaign.appClient)).raised).toStrictEqual(1n * MICRO_ALGOS_PER_ALGO)
  })

  test('CON-132 a goal-dropping cancel before the final day is allowed', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack, { goal: 2n * MICRO_ALGOS_PER_ALGO, deadlineOffset: 2 * SECONDS_PER_DAY })
    const backerA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backerB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const txidA = await pledge(
      stack,
      campaign.appClient,
      campaign.appId,
      backerA.addr.toString(),
      1n * MICRO_ALGOS_PER_ALGO,
      campaign.oracle,
    )
    await pledge(stack, campaign.appClient, campaign.appId, backerB.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)

    await spendCampaign(
      stack,
      campaign.appClient,
      campaign.appId,
      backerA.addr.toString(),
      0,
      1n * MICRO_ALGOS_PER_ALGO,
      txidA,
      'cancelPledge(uint64,uint64,byte[32],byte[])void',
      campaign.oracle,
    )
    expect((await campaignState(campaign.appClient)).raised).toStrictEqual(1n * MICRO_ALGOS_PER_ALGO)
  })

  test('CON-109 refund before the deadline is rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const txid = await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)
    const path = campaign.oracle.path(0)

    await expectSendRejected(
      stack,
      campaign.appId,
      () =>
        attemptCampaignSpend(
          stack,
          campaign,
          backer,
          0,
          1n * MICRO_ALGOS_PER_ALGO,
          txid,
          path,
          'refund(uint64,uint64,byte[32],byte[])void',
        ),
      /deadline has not passed/u,
      { accounts: [backer.addr.toString()], campaignBox: campaign.appId },
    )
  })

  test('CON-110 refund after the goal was reached is rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack, { goal: 1n * MICRO_ALGOS_PER_ALGO })
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const txid = await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, campaign.oracle)
    const path = campaign.oracle.path(0)
    await advanceTime(fixture, SECONDS_PER_DAY)

    await expectSendRejected(
      stack,
      campaign.appId,
      () =>
        attemptCampaignSpend(
          stack,
          campaign,
          backer,
          0,
          2n * MICRO_ALGOS_PER_ALGO,
          txid,
          path,
          'refund(uint64,uint64,byte[32],byte[])void',
        ),
      /goal was reached, no refunds/u,
      { accounts: [backer.addr.toString()], campaignBox: campaign.appId },
    )
  })

  test('CON-111 only the creator can claim', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack, { goal: 1n * MICRO_ALGOS_PER_ALGO })
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)
    await advanceTime(fixture, SECONDS_PER_DAY)

    await expectSendRejected(
      stack,
      campaign.appId,
      () =>
        campaign.appClient.send.call({
          method: 'claim()void',
          args: [],
          sender: backer.addr,
          appReferences: [stack.vault.appId],
          boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
          extraFee: microAlgos(2n * FEE_MICRO_ALGOS),
          suppressLog: true,
        }),
      /only the creator can claim/u,
      { accounts: [backer.addr.toString()], campaignBox: campaign.appId },
    )
  })

  test('CON-112 raw delete is rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)

    const composer = buildRawDeleteGroup(stack, campaign, campaign.creator)
    await expectSendRejected(stack, campaign.appId, () => composer.send({ suppressLog: true }), /unregister must precede delete/u, {
      campaignBox: campaign.appId,
    })
  })

  test(
    'CON-113 Registry unregister requires a matching trailing delete and rejects live campaigns',
    { tags: ['bad', 'always'] },
    async () => {
      const campaign = await createBadPathCampaign(fixture, stack)
      const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)

      const liveGroup = buildUnregisterDeleteGroup(stack, campaign.appId, {
        unregisterSender: campaign.creator,
        deleteSender: campaign.creator,
      })
      await expectSendRejected(stack, campaign.appId, () => liveGroup.send({ suppressLog: true }), /campaign is still live/u, {
        accounts: [campaign.creator.addr.toString(), backer.addr.toString(), stack.vault.address],
        campaignBox: campaign.appId,
      })

      const reachedCreator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const reached = await deployCampaign(stack, reachedCreator.addr.toString(), { goal: 1n * MICRO_ALGOS_PER_ALGO })
      const reachedBacker = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      await pledge(stack, reached.appClient, reached.appId, reachedBacker.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, new ClaimTreeOracle())
      await advanceTime(fixture, SECONDS_PER_DAY)
      const reachedGroup = buildUnregisterDeleteGroup(stack, reached.appId, {
        unregisterSender: reachedCreator,
        deleteSender: reachedCreator,
      })
      await expectSendRejected(stack, reached.appId, () => reachedGroup.send({ suppressLog: true }), /campaign is still live/u, {
        accounts: [reachedCreator.addr.toString(), reachedBacker.addr.toString(), stack.vault.address],
        campaignBox: reached.appId,
      })
      expect(await isRegistered(stack.registry.client, reached.appId, stack.ownerAddress)).toStrictEqual(true)

      const standalone = await createBadPathCampaign(fixture, stack)
      await expectSendRejected(
        stack,
        standalone.appId,
        () =>
          stack.registry.client.send.call({
            method: 'unregister(uint64)void',
            args: [standalone.appId],
            sender: standalone.creator.addr,
            appReferences: [standalone.appId],
            extraFee: microAlgos(FEE_MICRO_ALGOS),
            suppressLog: true,
          }),
        /delete must follow unregister/u,
        { accounts: [standalone.creator.addr.toString()], campaignBox: standalone.appId },
      )
      expect(await isRegistered(stack.registry.client, standalone.appId, stack.ownerAddress)).toStrictEqual(true)

      const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const targetA = await deployCampaign(stack, creator.addr.toString())
      const targetB = await deployCampaign(stack, creator.addr.toString())
      const mismatchedGroup = buildUnregisterDeleteGroup(stack, targetA.appId, {
        unregisterSender: creator,
        deleteSender: creator,
        deleteAppId: targetB.appId,
      })
      await expectSendRejected(
        stack,
        targetA.appId,
        () => mismatchedGroup.send({ suppressLog: true }),
        /delete must target the campaign/u,
        { accounts: [creator.addr.toString()], campaignBox: targetA.appId },
      )
      expect(await isRegistered(stack.registry.client, targetA.appId, stack.ownerAddress)).toStrictEqual(true)
      expect(await isRegistered(stack.registry.client, targetB.appId, stack.ownerAddress)).toStrictEqual(true)

      const pristine = await createBadPathCampaign(fixture, stack)
      const stranger = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const strangerGroup = buildUnregisterDeleteGroup(stack, pristine.appId, {
        unregisterSender: stranger,
        deleteSender: pristine.creator,
        declareVaultBox: false,
      })
      await expectSendRejected(
        stack,
        stack.registry.appId,
        () => strangerGroup.send({ suppressLog: true }),
        /only the campaign creator can unregister/u,
      )
      expect(await isRegistered(stack.registry.client, pristine.appId, stack.ownerAddress)).toStrictEqual(true)
    },
  )

  test('CON-114 credit without a preceding pledge is rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const composer = await buildCreditGroup(stack, campaign, backer, 1n * MICRO_ALGOS_PER_ALGO)
    await expectSendRejected(stack, stack.vault.appId, () => composer.send({ suppressLog: true }), /credit must follow pledge/u, {
      accounts: [backer.addr.toString()],
      campaignBox: campaign.appId,
    })
  })

  test('CON-115 top-level vault inner methods are rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const stranger = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)

    await expect(
      stack.vault.client.send.call({
        method: 'payBack(uint64,address,uint64)void',
        args: [campaign.appId, stranger.addr, 1n],
        sender: stranger.addr,
        appReferences: [campaign.appId],
        boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
        suppressLog: true,
      }),
    ).rejects.toThrow(/not the campaign app/u)
    await expect(
      stack.vault.client.send.call({
        method: 'payClaim(uint64)void',
        args: [campaign.appId],
        sender: stranger.addr,
        appReferences: [campaign.appId],
        boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
        suppressLog: true,
      }),
    ).rejects.toThrow(/not the campaign app/u)
    await expect(
      stack.vault.client.send.call({
        method: 'settle(uint64,byte[],uint64)void',
        args: [campaign.appId, new Uint8Array(32), 1n],
        sender: stranger.addr,
        appReferences: [campaign.appId],
        boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
        suppressLog: true,
      }),
    ).rejects.toThrow(/not the campaign app/u)
    await expect(
      stack.vault.client.send.call({
        method: 'notifyDelete(uint64)void',
        args: [campaign.appId],
        sender: stranger.addr,
        appReferences: [campaign.appId],
        boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
        suppressLog: true,
      }),
    ).rejects.toThrow(/not the campaign app/u)
  })

  test('CON-129 an app cannot pledge through an inner group', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const attacker = await fixture.context.generateAccount({ initialFunds: (10).algo(), suppressLog: true })

    const { appId: callerAppId } = await stack.algorand.send.appCreate({
      sender: attacker.addr,
      approvalProgram: INNER_CALLER_TEAL,
      clearStateProgram: '#pragma version 11\nint 1',
      schema: { globalInts: 0, globalByteSlices: 0, localInts: 0, localByteSlices: 0 },
      suppressLog: true,
    })
    await stack.algorand.send.payment({
      sender: attacker.addr,
      receiver: getApplicationAddress(callerAppId).toString(),
      amount: microAlgos(1n * MICRO_ALGOS_PER_ALGO),
      suppressLog: true,
    })

    const amount = 100_000n
    await expect(
      stack.algorand.send.appCall({
        sender: attacker.addr,
        appId: callerAppId,
        args: [appIdBytes(campaign.appId), appIdBytes(amount), decodeAddress(stack.vault.address).publicKey],
        appReferences: [campaign.appId],
        accountReferences: [stack.vault.address],
        extraFee: microAlgos(2n * FEE_MICRO_ALGOS),
        suppressLog: true,
      }),
    ).rejects.toThrow(/must be called from the top level/u)
  })

  test('CON-118 an impostor campaign cannot register', { tags: ['bad', 'always'] }, async () => {
    const composer = await buildRegisterGroup(stack, stack.registry.appId, { sender: stack.owner })
    await expectSendRejected(
      stack,
      stack.registry.appId,
      () => composer.send({ suppressLog: true }),
      /not an official kasakame campaign/u,
      {
        accounts: [stack.ownerAddress],
      },
    )
  })

  test(
    'CON-119 vault refund rejects an open box, a claimed box, a closed window, and an unknown position',
    { tags: ['bad', 'always'] },
    async () => {
      const open = await failedBadPathCampaign(fixture, stack)
      const openState = await campaignState(open.campaign.appClient)
      await expectSendRejected(
        stack,
        stack.vault.appId,
        () => refundFromVault(stack, open.campaign, open.backer, 0, 1n * MICRO_ALGOS_PER_ALGO, open.txid, open.campaign.oracle.path(0)),
        /campaign is not refundable/u,
        { campaignBox: open.campaign.appId },
      )
      expect(await campaignState(open.campaign.appClient)).toStrictEqual(openState)

      const claimedCreator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const claimedBacker = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const claimed = await deployCampaign(stack, claimedCreator.addr.toString(), { goal: 1n * MICRO_ALGOS_PER_ALGO })
      const claimedOracle = new ClaimTreeOracle()
      const claimedTxid = await pledge(
        stack,
        claimed.appClient,
        claimed.appId,
        claimedBacker.addr.toString(),
        1n * MICRO_ALGOS_PER_ALGO,
        claimedOracle,
      )
      await advanceTime(fixture, SECONDS_PER_DAY)
      await claimCampaign(stack, claimed.appId, claimedCreator.addr.toString())
      await expectSendRejected(
        stack,
        stack.vault.appId,
        () =>
          refundFromVault(
            stack,
            { ...claimed, creator: claimedCreator, oracle: claimedOracle },
            claimedBacker,
            0,
            1n * MICRO_ALGOS_PER_ALGO,
            claimedTxid,
            claimedOracle.path(0),
          ),
        /campaign is not refundable/u,
        { campaignBox: claimed.appId },
      )

      const window = await failedBadPathCampaign(fixture, stack)
      await deleteCampaign(stack, window.campaign.appId, window.campaign.creator.addr.toString())
      await advanceTime(fixture, MIN_REFUND_WINDOW_SECONDS + 4_000)
      await expectSendRejected(
        stack,
        stack.vault.appId,
        () =>
          refundFromVault(stack, window.campaign, window.backer, 0, 1n * MICRO_ALGOS_PER_ALGO, window.txid, window.campaign.oracle.path(0)),
        /refund window closed/u,
        { campaignBox: window.campaign.appId },
      )

      const unknown = await failedBadPathCampaign(fixture, stack)
      await deleteCampaign(stack, unknown.campaign.appId, unknown.campaign.creator.addr.toString())
      await expectSendRejected(
        stack,
        stack.vault.appId,
        () =>
          stack.vault.client.send.call({
            method: 'refund(uint64,uint64,uint64,byte[32],byte[])void',
            args: [unknown.campaign.appId, 1n, 1n * MICRO_ALGOS_PER_ALGO, Buffer.from(unknown.txid, 'hex'), new Uint8Array()],
            sender: unknown.backer.addr,
            boxReferences: [vaultBoxRef(stack.vault.appId, unknown.campaign.appId)],
            extraFee: microAlgos(FEE_MICRO_ALGOS),
            suppressLog: true,
          }),
        /unknown position/u,
        { campaignBox: unknown.campaign.appId },
      )
    },
  )

  test(
    'CON-120 settleOpen rejects before the deadline, after the goal, on a claimed box, and on a failed box',
    { tags: ['bad', 'always'] },
    async () => {
      const early = await createBadPathCampaign(fixture, stack)
      const earlyBacker = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      await pledge(stack, early.appClient, early.appId, earlyBacker.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, early.oracle)
      const earlyState = await campaignState(early.appClient)
      await expectSendRejected(
        stack,
        early.appId,
        () => settleOpen(stack, early.appId, earlyBacker.addr.toString()),
        /deadline has not passed/u,
        { accounts: [earlyBacker.addr.toString()], campaignBox: early.appId },
      )
      expect(await campaignState(early.appClient)).toStrictEqual(earlyState)

      const goal = await createBadPathCampaign(fixture, stack, { goal: 1n * MICRO_ALGOS_PER_ALGO })
      const goalBacker = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      await pledge(stack, goal.appClient, goal.appId, goalBacker.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, goal.oracle)
      await advanceTime(fixture, SECONDS_PER_DAY)
      await expectSendRejected(stack, goal.appId, () => settleOpen(stack, goal.appId, goalBacker.addr.toString()), /goal was reached/u, {
        accounts: [goalBacker.addr.toString()],
        campaignBox: goal.appId,
      })

      const claimedCreator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const claimedBacker = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const claimed = await deployCampaign(stack, claimedCreator.addr.toString(), { goal: 1n * MICRO_ALGOS_PER_ALGO })
      const claimedOracle = new ClaimTreeOracle()
      await pledge(stack, claimed.appClient, claimed.appId, claimedBacker.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, claimedOracle)
      await advanceTime(fixture, SECONDS_PER_DAY)
      await claimCampaign(stack, claimed.appId, claimedCreator.addr.toString())
      await expectSendRejected(
        stack,
        claimed.appId,
        () => settleOpen(stack, claimed.appId, claimedBacker.addr.toString()),
        /campaign is not open/u,
        { accounts: [claimedBacker.addr.toString()], campaignBox: claimed.appId },
      )

      const failed = await failedBadPathCampaign(fixture, stack)
      await deleteCampaign(stack, failed.campaign.appId, failed.campaign.creator.addr.toString())
      await expectSendRejected(
        stack,
        failed.campaign.appId,
        () => settleOpen(stack, failed.campaign.appId, failed.backer.addr.toString()),
        /campaign is not open/u,
        { accounts: [failed.backer.addr.toString()], campaignBox: failed.campaign.appId },
      )
    },
  )

  test('CON-121 releaseClaimed rejects a non-claimed box', { tags: ['bad', 'always'] }, async () => {
    const failed = await failedBadPathCampaign(fixture, stack)
    await deleteCampaign(stack, failed.campaign.appId, failed.campaign.creator.addr.toString())
    await expectSendRejected(
      stack,
      stack.vault.appId,
      () =>
        stack.vault.client.send.call({
          method: 'releaseClaimed(uint64)void',
          args: [failed.campaign.appId],
          sender: failed.backer.addr,
          boxReferences: [vaultBoxRef(stack.vault.appId, failed.campaign.appId)],
          suppressLog: true,
        }),
      /campaign not claimed/u,
      { accounts: [failed.backer.addr.toString()], campaignBox: failed.campaign.appId },
    )
  })

  test('CON-122 pledge payment cannot close or rekey', { tags: ['bad', 'always'] }, async () => {
    const close = await createBadPathCampaign(fixture, stack)
    const closeBacker = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const closeFrontier = close.oracle.frontier().peaks
    const closeComposer = await buildPledgeGroup(
      stack,
      close,
      closeBacker.addr.toString(),
      { amount: 1n * MICRO_ALGOS_PER_ALGO, closeRemainderTo: close.creator.addr.toString(), feePayer: stack.ownerAddress },
      closeFrontier,
    )
    await expectSendRejected(stack, close.appId, () => closeComposer.send({ suppressLog: true }), /payment must not close/u, {
      accounts: [closeBacker.addr.toString()],
      campaignBox: close.appId,
    })

    const rekey = await createBadPathCampaign(fixture, stack)
    const rekeyBacker = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const rekeyFrontier = rekey.oracle.frontier().peaks
    const rekeyComposer = await buildPledgeGroup(
      stack,
      rekey,
      rekeyBacker.addr.toString(),
      { amount: 1n * MICRO_ALGOS_PER_ALGO, rekeyTo: rekey.creator.addr.toString() },
      rekeyFrontier,
    )
    await expectSendRejected(stack, rekey.appId, () => rekeyComposer.send({ suppressLog: true }), /payment must not rekey/u, {
      accounts: [rekeyBacker.addr.toString()],
      campaignBox: rekey.appId,
    })
  })

  test(
    'CON-123 credit guards reject ClearState, wrong amount/app/selector/cross-campaign, non-final, and repeated credits',
    { tags: ['bad', 'always'] },
    async () => {
      const cases: { credit: CreditOptions; message: RegExp }[] = [
        {
          credit: { rawSelector: new Uint8Array(4), onComplete: OnApplicationComplete.ClearStateOC },
          message: /credit must be a NoOp call/u,
        },
        { credit: { amount: 2n * MICRO_ALGOS_PER_ALGO }, message: /credit amount mismatch/u },
        { credit: { appId: stack.registry.appId }, message: /credit must call the vault/u },
        { credit: { rawSelector: new Uint8Array(4) }, message: /credit selector mismatch/u },
        { credit: { trailingTxn: true }, message: /final transaction in the group/u },
        { credit: { count: 2 }, message: /final transaction in the group/u },
      ]
      for (const { credit, message } of cases) {
        const campaign = await createBadPathCampaign(fixture, stack)
        const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
        const frontier = campaign.oracle.frontier().peaks
        const composer = await buildPledgeGroup(
          stack,
          campaign,
          backer.addr.toString(),
          { amount: 1n * MICRO_ALGOS_PER_ALGO },
          frontier,
          credit,
        )
        await expectSendRejected(stack, campaign.appId, () => composer.send({ suppressLog: true }), message, {
          accounts: [backer.addr.toString()],
          campaignBox: campaign.appId,
        })
      }

      const campaignA = await createBadPathCampaign(fixture, stack)
      const campaignB = await createBadPathCampaign(fixture, stack)
      const crossBacker = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      // Campaign.pledge rejects the next call first; Vault.credit's matching guard stays defense-in-depth.
      const crossComposer = await buildPledgeGroup(
        stack,
        campaignA,
        crossBacker.addr.toString(),
        { amount: 1n * MICRO_ALGOS_PER_ALGO },
        campaignA.oracle.frontier().peaks,
        { campaignId: campaignB.appId },
      )
      await expectSendRejected(stack, campaignA.appId, () => crossComposer.send({ suppressLog: true }), /credit app mismatch/u, {
        accounts: [crossBacker.addr.toString(), stack.vault.address],
        campaignBox: campaignA.appId,
      })
      expect(await campaignBoxExists(stack.vault.client, campaignB.appId)).toStrictEqual(false)
    },
  )

  test('CON-124 a deleted campaign cannot be pledged or credited', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    await deleteCampaign(stack, campaign.appId, campaign.creator.addr.toString())
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const frontier = campaign.oracle.frontier().peaks
    const composer = await buildPledgeGroup(stack, campaign, backer.addr.toString(), { amount: 1n * MICRO_ALGOS_PER_ALGO }, frontier)
    await expectSendRejected(stack, campaign.appId, () => composer.send({ suppressLog: true }), undefined, {
      accounts: [backer.addr.toString()],
      campaignBox: campaign.appId,
    })
  })

  test('CON-125 double spends and stale proofs are rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backerA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backerB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const txidA = await pledge(
      stack,
      campaign.appClient,
      campaign.appId,
      backerA.addr.toString(),
      1n * MICRO_ALGOS_PER_ALGO,
      campaign.oracle,
    )
    const txidB = await pledge(
      stack,
      campaign.appClient,
      campaign.appId,
      backerB.addr.toString(),
      1n * MICRO_ALGOS_PER_ALGO,
      campaign.oracle,
    )
    const oldPathA = campaign.oracle.path(0)
    const oldPathB = campaign.oracle.path(1)

    await spendCampaign(
      stack,
      campaign.appClient,
      campaign.appId,
      backerA.addr.toString(),
      0,
      1n * MICRO_ALGOS_PER_ALGO,
      txidA,
      'cancelPledge(uint64,uint64,byte[32],byte[])void',
      campaign.oracle,
    )
    const state = await campaignState(campaign.appClient)
    const box = await campaignBox(stack.vault.client, campaign.appId)

    const use = async (backer: Account, k: number, txid: string, path: typeof oldPathA): Promise<void> => {
      const blob = concatHex([...path.siblings, ...(path.top === null ? [] : [path.top]), ...path.lower])
      await campaign.appClient.send.call({
        method: 'cancelPledge(uint64,uint64,byte[32],byte[])void',
        args: [BigInt(k), 1n * MICRO_ALGOS_PER_ALGO, Buffer.from(txid, 'hex'), blob],
        sender: backer.addr,
        appReferences: [stack.vault.appId],
        boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
        extraFee: microAlgos(spendExtraFee(path, 2)),
        suppressLog: true,
      })
    }

    await expect(use(backerA, 0, txidA, oldPathA)).rejects.toThrow(/proof does not match root/u)
    await expect(use(backerB, 1, txidB, oldPathB)).rejects.toThrow(/proof does not match root/u)
    expect(await campaignState(campaign.appClient)).toStrictEqual(state)
    expect(await campaignBox(stack.vault.client, campaign.appId)).toStrictEqual(box)

    const current = campaign.oracle.path(1)
    const currentBlob = concatHex([...current.siblings, ...(current.top === null ? [] : [current.top]), ...current.lower])
    const doubleGroup = stack.algorand.send.newGroup()
    for (let i = 0; i < 2; i++) {
      doubleGroup.addAppCallMethodCall({
        appId: campaign.appId,
        method: ABIMethod.fromSignature('cancelPledge(uint64,uint64,byte[32],byte[])void'),
        args: [1n, 1n * MICRO_ALGOS_PER_ALGO, Buffer.from(txidB, 'hex'), currentBlob],
        sender: backerB.addr,
        note: new TextEncoder().encode(`double-spend-${i.toString()}`),
        appReferences: [stack.vault.appId],
        boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
        extraFee: microAlgos(spendExtraFee(current, 2)),
      })
    }
    await expect(doubleGroup.send({ suppressLog: true })).rejects.toThrow(/proof does not match root/u)
    expect(await campaignState(campaign.appClient)).toStrictEqual(state)
    expect(await campaignBox(stack.vault.client, campaign.appId)).toStrictEqual(box)

    const fresh = campaign.oracle.path(1)
    const flip = (hex: string): string => `${hex.startsWith('00') ? '01' : '00'}${hex.slice(2)}`
    const first = fresh.siblings[0] ?? fresh.top ?? fresh.lower[0] ?? ''
    let forged: typeof fresh
    if (fresh.siblings.length > 0) {
      forged = { ...fresh, siblings: [flip(first), ...fresh.siblings.slice(1)] }
    } else if (fresh.top === null) {
      forged = { ...fresh, lower: [flip(first), ...fresh.lower.slice(1)] }
    } else {
      forged = { ...fresh, top: flip(first) }
    }
    await expect(use(backerB, 1, txidB, forged)).rejects.toThrow(/proof does not match root/u)
    await spendCampaign(
      stack,
      campaign.appClient,
      campaign.appId,
      backerB.addr.toString(),
      1,
      1n * MICRO_ALGOS_PER_ALGO,
      txidB,
      'cancelPledge(uint64,uint64,byte[32],byte[])void',
      campaign.oracle,
    )
  })

  test('CON-133 a stranger cannot spend a victim’s proof', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const victim = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const stranger = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const txid = await pledge(stack, campaign.appClient, campaign.appId, victim.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)
    const path = campaign.oracle.path(0)

    await expectSendRejected(
      stack,
      campaign.appId,
      () =>
        attemptCampaignSpend(
          stack,
          campaign,
          stranger,
          0,
          1n * MICRO_ALGOS_PER_ALGO,
          txid,
          path,
          'cancelPledge(uint64,uint64,byte[32],byte[])void',
        ),
      /proof does not match root/u,
      { accounts: [victim.addr.toString(), stack.vault.address], campaignBox: campaign.appId },
    )

    await spendCampaign(
      stack,
      campaign.appClient,
      campaign.appId,
      victim.addr.toString(),
      0,
      1n * MICRO_ALGOS_PER_ALGO,
      txid,
      'cancelPledge(uint64,uint64,byte[32],byte[])void',
      campaign.oracle,
    )
  })

  test('CON-134 a proof from one campaign cannot be replayed on another', { tags: ['bad', 'always'] }, async () => {
    const campaignA = await createBadPathCampaign(fixture, stack)
    const campaignB = await createBadPathCampaign(fixture, stack)
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const txidA = await pledge(
      stack,
      campaignA.appClient,
      campaignA.appId,
      backer.addr.toString(),
      1n * MICRO_ALGOS_PER_ALGO,
      campaignA.oracle,
    )
    const txidB = await pledge(
      stack,
      campaignB.appClient,
      campaignB.appId,
      backer.addr.toString(),
      1n * MICRO_ALGOS_PER_ALGO,
      campaignB.oracle,
    )
    const pathA = campaignA.oracle.path(0)

    await expectSendRejected(
      stack,
      campaignB.appId,
      () =>
        attemptCampaignSpend(
          stack,
          campaignB,
          backer,
          0,
          1n * MICRO_ALGOS_PER_ALGO,
          txidA,
          pathA,
          'cancelPledge(uint64,uint64,byte[32],byte[])void',
        ),
      /proof does not match root/u,
      { accounts: [stack.vault.address], campaignBox: campaignB.appId },
    )

    await spendCampaign(
      stack,
      campaignB.appClient,
      campaignB.appId,
      backer.addr.toString(),
      0,
      1n * MICRO_ALGOS_PER_ALGO,
      txidB,
      'cancelPledge(uint64,uint64,byte[32],byte[])void',
      campaignB.oracle,
    )
  })

  test('CON-135 a valid proof with a changed amount or position is rejected', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const backerA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backerB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const txidA = await pledge(
      stack,
      campaign.appClient,
      campaign.appId,
      backerA.addr.toString(),
      1n * MICRO_ALGOS_PER_ALGO,
      campaign.oracle,
    )
    await pledge(stack, campaign.appClient, campaign.appId, backerB.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)
    const pathA = campaign.oracle.path(0)

    await expectSendRejected(
      stack,
      campaign.appId,
      () =>
        attemptCampaignSpend(
          stack,
          campaign,
          backerA,
          0,
          1n * MICRO_ALGOS_PER_ALGO + 1n,
          txidA,
          pathA,
          'cancelPledge(uint64,uint64,byte[32],byte[])void',
        ),
      /proof does not match root/u,
      { accounts: [stack.vault.address], campaignBox: campaign.appId },
    )

    await expectSendRejected(
      stack,
      campaign.appId,
      () =>
        attemptCampaignSpend(
          stack,
          campaign,
          backerA,
          1,
          1n * MICRO_ALGOS_PER_ALGO,
          txidA,
          pathA,
          'cancelPledge(uint64,uint64,byte[32],byte[])void',
        ),
      /proof does not match root/u,
      { accounts: [stack.vault.address], campaignBox: campaign.appId },
    )

    await spendCampaign(
      stack,
      campaign.appClient,
      campaign.appId,
      backerA.addr.toString(),
      0,
      1n * MICRO_ALGOS_PER_ALGO,
      txidA,
      'cancelPledge(uint64,uint64,byte[32],byte[])void',
      campaign.oracle,
    )
  })

  test(
    'CON-126 Registry register rejects non-creators, different vaults, and double registration',
    { tags: ['bad', 'always'] },
    async () => {
      const nonCreatorCampaign = await createBadPathCampaign(fixture, stack, { register: false })
      const stranger = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const nonCreatorComposer = await buildRegisterGroup(stack, nonCreatorCampaign.appId, { sender: stranger })
      await expectSendRejected(
        stack,
        stack.registry.appId,
        () => nonCreatorComposer.send({ suppressLog: true }),
        /only the campaign creator can register/u,
        { accounts: [stranger.addr.toString()] },
      )

      const differentVault = await createBadPathCampaign(fixture, stack, { register: false, vaultId: stack.registry.appId })
      const differentComposer = await buildRegisterGroup(stack, differentVault.appId, { sender: differentVault.creator })
      await expectSendRejected(
        stack,
        stack.registry.appId,
        () => differentComposer.send({ suppressLog: true }),
        /campaign vault is not the official vault/u,
        { accounts: [differentVault.creator.addr.toString()] },
      )

      const double = await createBadPathCampaign(fixture, stack)
      const doubleComposer = await buildRegisterGroup(stack, double.appId, { sender: double.creator })
      await expectSendRejected(
        stack,
        stack.registry.appId,
        () => doubleComposer.send({ suppressLog: true }),
        /campaign already registered/u,
        { accounts: [double.creator.addr.toString()] },
      )
    },
  )

  test('CON-127 Registry register deposit and group guards', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack, { register: false })
    const creator = campaign.creator.addr.toString()
    const stranger = await fixture.context.generateAccount({ initialFunds: (10).algo(), suppressLog: true })

    const expectRegisterRejected = async (options: Partial<RegisterAttemptOptions>, message: RegExp): Promise<void> => {
      const composer = await buildRegisterGroup(stack, campaign.appId, { sender: campaign.creator, ...options })
      await expectSendRejected(stack, stack.registry.appId, () => composer.send({ suppressLog: true }), message, {
        accounts: [creator, stack.registry.address],
      })
    }

    await expectRegisterRejected({ amount: REGISTER_DEPOSIT_MICRO_ALGOS - 1n }, /registration deposit must be exact/u)
    await expectRegisterRejected({ amount: REGISTER_DEPOSIT_MICRO_ALGOS + 1n }, /registration deposit must be exact/u)
    await expectRegisterRejected({ receiver: creator }, /payment must be made to the registry/u)
    await expectRegisterRejected({ sender: campaign.creator, paymentSender: stranger }, /payment must come from the caller/u)
    await expectRegisterRejected({ trailing: true }, /register must be the final transaction in the group/u)
    // Creator owns the campaign app, so the ledger rejects close before TEAL runs; registry/contract.algo.spec.ts covers the TEAL guard.
    await expectRegisterRejected({ closeRemainderTo: stranger.addr.toString() }, /cannot close/u)
    await expectRegisterRejected({ rekeyTo: creator }, /payment must not rekey/u)
    expect((await campaignState(campaign.appClient)).n).toStrictEqual(0n)
    expect(await campaignBoxExists(stack.vault.client, campaign.appId)).toStrictEqual(false)
  })

  test(
    'CON-136 vault totalLiability MBR guard rejects a new box when storage reserve is exhausted and recovers after top-up',
    { tags: ['bad', 'always'] },
    async () => {
      const tightFixture = algorandFixture()
      const tightStack = await deployStack(tightFixture, { fundVault: ACCOUNT_BASE_MICRO_ALGOS + VAULT_BOX_MBR_MICRO_ALGOS })
      const creator = await tightFixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const backer = await tightFixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })

      const first = await deployCampaign(tightStack, creator.addr.toString())
      await pledge(tightStack, first.appClient, first.appId, backer.addr.toString(), 10n * MICRO_ALGOS_PER_ALGO, new ClaimTreeOracle())

      // Vault holds 10 ALGO of escrowed funds from campaign 1, but zero free storage reserve for a second box.
      const second = await deployCampaign(tightStack, creator.addr.toString())
      await expectSendRejected(
        tightStack,
        second.appId,
        () => pledge(tightStack, second.appClient, second.appId, backer.addr.toString(), MICRO_ALGOS_PER_ALGO, new ClaimTreeOracle()),
        /insufficient vault storage reserve/u,
        { accounts: [backer.addr.toString(), tightStack.vault.address] },
      )
      expect(await campaignBoxExists(tightStack.vault.client, second.appId)).toStrictEqual(false)

      // Topping up the vault with one box MBR unblocks campaign 2 without touching escrowed funds.
      await tightStack.algorand.send.payment({
        sender: tightStack.owner.addr,
        receiver: tightStack.vault.address,
        amount: microAlgos(VAULT_BOX_MBR_MICRO_ALGOS),
        suppressLog: true,
      })
      await pledge(tightStack, second.appClient, second.appId, backer.addr.toString(), MICRO_ALGOS_PER_ALGO, new ClaimTreeOracle())
      expect(await campaignBoxExists(tightStack.vault.client, second.appId)).toStrictEqual(true)
    },
  )

  test('CON-137 Campaign.abort rejects non-creator, post-deadline calls, and post-abort actions', { tags: ['bad', 'always'] }, async () => {
    const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })

    const funded = await deployCampaign(stack, creator.addr.toString(), { goal: MICRO_ALGOS_PER_ALGO })
    await pledge(stack, funded.appClient, funded.appId, backer.addr.toString(), MICRO_ALGOS_PER_ALGO, new ClaimTreeOracle())

    await expectSendRejected(
      stack,
      funded.appId,
      () => abortCampaign(stack, funded.appId, backer.addr.toString()),
      /only the creator can abort/u,
      { accounts: [backer.addr.toString()], campaignBox: funded.appId },
    )

    await advanceTime(fixture, SECONDS_PER_DAY)
    await expectSendRejected(
      stack,
      funded.appId,
      () => abortCampaign(stack, funded.appId, creator.addr.toString()),
      /deadline has passed/u,
      { accounts: [creator.addr.toString()], campaignBox: funded.appId },
    )

    const aborted = await deployCampaign(stack, creator.addr.toString(), { goal: MICRO_ALGOS_PER_ALGO })
    const oracle = new ClaimTreeOracle()
    await pledge(stack, aborted.appClient, aborted.appId, backer.addr.toString(), MICRO_ALGOS_PER_ALGO, oracle)
    await abortCampaign(stack, aborted.appId, creator.addr.toString())

    await expectSendRejected(
      stack,
      aborted.appId,
      () => abortCampaign(stack, aborted.appId, creator.addr.toString()),
      /campaign is not open/u,
      { accounts: [creator.addr.toString()], campaignBox: aborted.appId },
    )
    await expectSendRejected(
      stack,
      aborted.appId,
      () => pledge(stack, aborted.appClient, aborted.appId, backer.addr.toString(), MIN_PLEDGE_MICRO_ALGOS, oracle),
      /campaign is not open/u,
      { accounts: [backer.addr.toString(), stack.vault.address], campaignBox: aborted.appId },
    )
    await advanceTime(fixture, SECONDS_PER_DAY)
    await expectSendRejected(
      stack,
      aborted.appId,
      () => claimCampaign(stack, aborted.appId, creator.addr.toString()),
      /campaign is not open/u,
      {
        accounts: [creator.addr.toString()],
        campaignBox: aborted.appId,
      },
    )
  })

  test(
    'CON-138 state-machine guards reject claim below goal, post-deadline pledge, post-abort cancel, and non-failed finalize',
    { tags: ['bad', 'always'] },
    async () => {
      const below = await createBadPathCampaign(fixture, stack, { goal: 2n * MICRO_ALGOS_PER_ALGO })
      const belowBacker = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      await pledge(stack, below.appClient, below.appId, belowBacker.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, below.oracle)

      const late = await createBadPathCampaign(fixture, stack)
      const lateBacker = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })

      const claimed = await createBadPathCampaign(fixture, stack, { goal: 1n * MICRO_ALGOS_PER_ALGO })
      const claimedBacker = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      await pledge(stack, claimed.appClient, claimed.appId, claimedBacker.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, claimed.oracle)

      await advanceTime(fixture, SECONDS_PER_DAY)

      await expectSendRejected(
        stack,
        below.appId,
        () => claimCampaign(stack, below.appId, below.creator.addr.toString()),
        /goal not reached/u,
        { accounts: [below.creator.addr.toString(), stack.vault.address], campaignBox: below.appId },
      )

      await expectSendRejected(
        stack,
        late.appId,
        () => pledge(stack, late.appClient, late.appId, lateBacker.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, late.oracle),
        /pledging is closed/u,
        { accounts: [lateBacker.addr.toString(), stack.vault.address], campaignBox: late.appId },
      )

      await claimCampaign(stack, claimed.appId, claimed.creator.addr.toString())

      await expectSendRejected(
        stack,
        stack.vault.appId,
        () =>
          stack.vault.client.send.call({
            method: 'finalize(uint64)void',
            args: [below.appId],
            sender: belowBacker.addr,
            boxReferences: [vaultBoxRef(stack.vault.appId, below.appId)],
            extraFee: microAlgos(FEE_MICRO_ALGOS),
            suppressLog: true,
          }),
        /campaign is not failed/u,
        { accounts: [belowBacker.addr.toString(), stack.vault.address], campaignBox: below.appId },
      )

      await expectSendRejected(
        stack,
        stack.vault.appId,
        () =>
          stack.vault.client.send.call({
            method: 'finalize(uint64)void',
            args: [claimed.appId],
            sender: claimedBacker.addr,
            boxReferences: [vaultBoxRef(stack.vault.appId, claimed.appId)],
            extraFee: microAlgos(FEE_MICRO_ALGOS),
            suppressLog: true,
          }),
        /campaign is not failed/u,
        { accounts: [claimedBacker.addr.toString(), stack.vault.address], campaignBox: claimed.appId },
      )

      const aborted = await createBadPathCampaign(fixture, stack, { goal: 1n * MICRO_ALGOS_PER_ALGO })
      const abortedBacker = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
      const abortedTxid = await pledge(
        stack,
        aborted.appClient,
        aborted.appId,
        abortedBacker.addr.toString(),
        1n * MICRO_ALGOS_PER_ALGO,
        aborted.oracle,
      )
      await abortCampaign(stack, aborted.appId, aborted.creator.addr.toString())

      await expectSendRejected(
        stack,
        aborted.appId,
        () =>
          attemptCampaignSpend(
            stack,
            aborted,
            abortedBacker,
            0,
            1n * MICRO_ALGOS_PER_ALGO,
            abortedTxid,
            aborted.oracle.path(0),
            'cancelPledge(uint64,uint64,byte[32],byte[])void',
          ),
        /campaign is not open/u,
        { accounts: [abortedBacker.addr.toString(), stack.vault.address], campaignBox: aborted.appId },
      )
    },
  )

  test('CON-139 oversized spend paths clamp OpUp budget and fail on path length', { tags: ['bad', 'always'] }, async () => {
    // 1.5x the protocol cap exceeds the 16-inner-transaction budget while fitting the 2,048-byte app-args limit.
    const oversizedPath = Buffer.alloc(((MAX_PATH_ELEMENTS * 3) / 2) * 32)
    const halfPath = Array<string>(MAX_PATH_ELEMENTS / 2).fill('00')
    const clampedPath = { siblings: halfPath, top: null, lower: halfPath }

    const campaign = await createBadPathCampaign(fixture, stack)
    const backer = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const txid = await pledge(stack, campaign.appClient, campaign.appId, backer.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, campaign.oracle)
    await expectSendRejected(
      stack,
      campaign.appId,
      () =>
        campaign.appClient.send.call({
          method: 'cancelPledge(uint64,uint64,byte[32],byte[])void',
          args: [0n, 1n * MICRO_ALGOS_PER_ALGO, Buffer.from(txid, 'hex'), oversizedPath],
          sender: backer.addr,
          appReferences: [stack.vault.appId],
          boxReferences: [vaultBoxRef(stack.vault.appId, campaign.appId)],
          extraFee: microAlgos(spendExtraFee(clampedPath, 2)),
          suppressLog: true,
        }),
      /bad path length/u,
      { accounts: [backer.addr.toString()], campaignBox: campaign.appId },
    )

    const failed = await failedBadPathCampaign(fixture, stack)
    await deleteCampaign(stack, failed.campaign.appId, failed.campaign.creator.addr.toString())
    await expectSendRejected(
      stack,
      stack.vault.appId,
      () =>
        stack.vault.client.send.call({
          method: 'refund(uint64,uint64,uint64,byte[32],byte[])void',
          args: [failed.campaign.appId, 0n, 1n * MICRO_ALGOS_PER_ALGO, Buffer.from(failed.txid, 'hex'), oversizedPath],
          sender: failed.backer.addr,
          boxReferences: [vaultBoxRef(stack.vault.appId, failed.campaign.appId)],
          extraFee: microAlgos(spendExtraFee(clampedPath, 1)),
          suppressLog: true,
        }),
      /bad path length/u,
      { accounts: [failed.backer.addr.toString()], campaignBox: failed.campaign.appId },
    )
  })

  test('CON-140 malformed fixed-width txids reject at the ABI boundary', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    const malformedTxid = new Uint8Array(16)
    const abiLengthError = /invalid number of bytes for arc4.static_array<arc4.uint8, 32>/u
    await expectSendRejected(
      stack,
      campaign.appId,
      () => {
        const composer = stack.algorand.send.newGroup()
        composer.addAppCall({
          appId: campaign.appId,
          sender: campaign.creator.addr.toString(),
          args: [
            Buffer.from(SELECTORS.cancelPledge, 'hex'),
            appIdBytes(0n),
            appIdBytes(1n * MICRO_ALGOS_PER_ALGO),
            malformedTxid,
            Buffer.from([0, 0]),
          ],
        })
        return composer.send({ suppressLog: true })
      },
      abiLengthError,
      { accounts: [campaign.creator.addr.toString()], campaignBox: campaign.appId },
    )
    await expectSendRejected(
      stack,
      campaign.appId,
      () => {
        const composer = stack.algorand.send.newGroup()
        composer.addAppCall({
          appId: campaign.appId,
          sender: campaign.creator.addr.toString(),
          args: [
            Buffer.from(SELECTORS.refund, 'hex'),
            appIdBytes(0n),
            appIdBytes(1n * MICRO_ALGOS_PER_ALGO),
            malformedTxid,
            Buffer.from([0, 0]),
          ],
        })
        return composer.send({ suppressLog: true })
      },
      abiLengthError,
      { accounts: [campaign.creator.addr.toString()], campaignBox: campaign.appId },
    )
    await expectSendRejected(
      stack,
      stack.vault.appId,
      () => {
        const composer = stack.algorand.send.newGroup()
        composer.addAppCall({
          appId: stack.vault.appId,
          sender: stack.ownerAddress,
          args: [
            Buffer.from(SELECTORS.vaultRefund, 'hex'),
            appIdBytes(campaign.appId),
            appIdBytes(0n),
            appIdBytes(1n * MICRO_ALGOS_PER_ALGO),
            malformedTxid,
            Buffer.from([0, 0]),
          ],
        })
        return composer.send({ suppressLog: true })
      },
      abiLengthError,
      { accounts: [stack.ownerAddress] },
    )
  })

  test('CON-128 create accepts 123/117 byte metadata and rejects 124/118', { tags: ['bad', 'always'] }, async () => {
    const creator = stack.owner.addr.toString()
    const campaign = await deployCampaign(stack, creator, {
      title: 't'.repeat(123),
      uri: 'u'.repeat(117),
    })
    const title = asBytes(await campaign.appClient.state.global.getValue('title'))
    const uri = asBytes(await campaign.appClient.state.global.getValue('metadataUri'))
    expect(title.length).toStrictEqual(123)
    expect(uri.length).toStrictEqual(117)

    await expect(deployCampaign(stack, creator, { title: 't'.repeat(124) })).rejects.toThrow(/title must be 123 bytes or fewer/u)
    await expect(deployCampaign(stack, creator, { uri: 'u'.repeat(118) })).rejects.toThrow(/metadata uri must be 117 bytes or fewer/u)
  })

  test('CON-250 UpdateApplication is rejected on Campaign, ClaimsVault, and Registry', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    for (const { appId, sender } of guardedApps(campaign)) {
      const { params } = await stack.algorand.client.algod.getApplicationByID(appId).do()
      if (params === undefined) throw new Error(`app ${appId.toString()} has no params`)
      await expectRejected(stack, appId, (composer) => {
        composer.addAppUpdate({
          sender,
          appId,
          approvalProgram: params.clearStateProgram,
          clearStateProgram: params.clearStateProgram,
        })
      })
    }
  })

  test('CON-251 raw DeleteApplication is rejected on Campaign, ClaimsVault, and Registry', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    for (const { appId, sender } of guardedApps(campaign)) {
      await expectRejected(stack, appId, (composer) => {
        composer.addAppDelete({ sender, appId })
      })
      await expectRejected(stack, appId, (composer) => {
        composer.addAppDelete({ sender, appId, args: [new Uint8Array(4)] })
      })
    }
  })

  test('CON-252 OptIn and CloseOut are rejected on Campaign, ClaimsVault, and Registry', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    for (const { appId, sender } of guardedApps(campaign)) {
      for (const onComplete of [OnApplicationComplete.OptInOC, OnApplicationComplete.CloseOutOC] as const) {
        await expectRejected(stack, appId, (composer) => {
          composer.addAppCall({ sender, appId, onComplete })
        })
      }
    }
  })

  test('CON-253 ClearState cannot delete or alter the apps', { tags: ['bad', 'always'] }, async () => {
    const campaign = await createBadPathCampaign(fixture, stack)
    for (const { appId, sender } of guardedApps(campaign)) {
      await expectRejected(stack, appId, (composer) => {
        composer.addAppCall({ sender, appId, onComplete: OnApplicationComplete.ClearStateOC })
      })
    }
  })
})
