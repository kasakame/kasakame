import { algorandFixture } from '@algorandfoundation/algokit-utils/testing'
import { MICRO_ALGOS_PER_ALGO, SECONDS_PER_DAY } from '@kasakame/constants'
import { advanceTime } from '@kasakame/utils/testing'
import { beforeAll, describe, expect, test } from 'vitest'
import type { ContractStack } from './utils'
import {
  ClaimTreeOracle,
  abortCampaign,
  claimCampaign,
  deleteCampaign,
  deployCampaign,
  deployStack,
  pledge,
  spendCampaign,
  spendVault,
} from './utils'
import { measureEnabled, printMeasurementReport } from './utils/measure'

/**
 * 99 - opt-in contract cost report; runs only through `npm run test:measure`.
 */
describe.skipIf(!measureEnabled())('contract cost report', { tags: ['chain'] }, () => {
  const fixture = algorandFixture()
  let stack: ContractStack

  beforeAll(async () => {
    stack = await deployStack(fixture)
  })

  test('measures the compiled and LocalNet cost surface', async () => {
    const creator = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backerA = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backerB = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })
    const backerC = await fixture.context.generateAccount({ initialFunds: (100).algo(), suppressLog: true })

    const failed = await deployCampaign(stack, creator.addr.toString())
    const oracle = new ClaimTreeOracle()
    const txA = await pledge(stack, failed.appClient, failed.appId, backerA.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, oracle)
    const txB = await pledge(stack, failed.appClient, failed.appId, backerB.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, oracle)
    const txC = await pledge(stack, failed.appClient, failed.appId, backerC.addr.toString(), 3n * MICRO_ALGOS_PER_ALGO, oracle)

    await spendCampaign(
      stack,
      failed.appClient,
      failed.appId,
      backerB.addr.toString(),
      1,
      1n * MICRO_ALGOS_PER_ALGO,
      txB,
      'cancelPledge(uint64,uint64,byte[32],byte[])void',
      oracle,
    )
    await advanceTime(fixture, SECONDS_PER_DAY)
    await spendCampaign(
      stack,
      failed.appClient,
      failed.appId,
      backerA.addr.toString(),
      0,
      2n * MICRO_ALGOS_PER_ALGO,
      txA,
      'refund(uint64,uint64,byte[32],byte[])void',
      oracle,
    )
    await deleteCampaign(stack, failed.appId, creator.addr.toString())
    await spendVault(stack, failed.appId, backerC.addr.toString(), 2, 3n * MICRO_ALGOS_PER_ALGO, txC, oracle)

    const successful = await deployCampaign(stack, creator.addr.toString(), { goal: 3n * MICRO_ALGOS_PER_ALGO })
    const successOracle = new ClaimTreeOracle()
    await pledge(stack, successful.appClient, successful.appId, backerA.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, successOracle)
    await pledge(stack, successful.appClient, successful.appId, backerB.addr.toString(), 1n * MICRO_ALGOS_PER_ALGO, successOracle)
    await advanceTime(fixture, SECONDS_PER_DAY)
    await claimCampaign(stack, successful.appId, creator.addr.toString())

    const aborted = await deployCampaign(stack, creator.addr.toString())
    const abortOracle = new ClaimTreeOracle()
    await pledge(stack, aborted.appClient, aborted.appId, backerA.addr.toString(), 2n * MICRO_ALGOS_PER_ALGO, abortOracle)
    await abortCampaign(stack, aborted.appId, creator.addr.toString())

    expect(printMeasurementReport()).toBeGreaterThan(0)
  })
})
