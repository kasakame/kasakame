import { LogicError } from '@algorandfoundation/algokit-utils/types/logic-error'
import { REGISTRY_BOX_PREFIX } from '@kasakame/constants'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ClaimTree from '../claim-tree/index.js'
import { setSdkLogger } from '../runtime/log.js'
import { chainMocks } from '../test/chain.js'
import { configureTestSdk } from '../test/sdk.js'
import * as transactions from './index.js'
import { registrationBox } from './register.js'
import * as fixtures from './test-fixtures.js'

vi.mock('../claim-tree/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ClaimTree>()
  const { clearTreeCacheMock, loadTreeMock, frontierMock, pathBlobMock } = await import('./test-fixtures.js')
  return {
    ...actual,
    clearTreeCache: (...args: unknown[]) => clearTreeCacheMock(...args),
    loadTree: (...args: unknown[]) => loadTreeMock(...args),
    frontierForPledge: (...args: unknown[]) => frontierMock(...args),
    pathBlobForRefund: (...args: unknown[]) => pathBlobMock(...args),
  }
})

beforeEach(() => {
  fixtures.resetMocks()
  configureTestSdk()
  setSdkLogger(fixtures.loggerMock)
})

describe('registerCampaign', () => {
  it('registrationBox encodes the app id big-endian after the prefix', () => {
    expect(registrationBox(0x0102030405060708n, 1_001n)).toStrictEqual([
      {
        appId: 1001n,
        name: new Uint8Array([REGISTRY_BOX_PREFIX.charCodeAt(0), 1, 2, 3, 4, 5, 6, 7, 8]),
      },
    ])
  })

  it('registerCampaign retries registration and tolerates an already-registered campaign', async () => {
    await expect(transactions.registerCampaign(9n, fixtures.session)).resolves.toStrictEqual({
      txIds: ['CLIENT'],
      confirmedRound: 99n,
      appId: 9n,
    })
    expect(fixtures.sendRegisterMock).toHaveBeenCalledOnce()
    expect(chainMocks.indexerHealth).toHaveBeenCalledOnce()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.register.requested', {
      appId: '9',
      sender: 'ADDRESS',
      minFee: '1000',
      extraFee: '0',
    })
    const confirmed = fixtures.loggerMock.info.mock.calls.find(([event]) => event === 'campaign.register.registered')?.[1]
    expect(confirmed).toMatchObject({
      appId: '9',
      sender: 'ADDRESS',
      txIds: ['CLIENT'],
      confirmedRound: '99',
    })
    expect(confirmed?.durationMs).toStrictEqual(expect.any(Number))

    fixtures.sendRegisterMock.mockRejectedValueOnce(new Error('campaign already registered'))
    await expect(transactions.registerCampaign(9n, fixtures.session)).resolves.toStrictEqual({
      txIds: [],
      appId: 9n,
      skipped: true,
      reason: 'already-registered',
    })
    expect(fixtures.sendRegisterMock).toHaveBeenCalledTimes(2)
    expect(chainMocks.indexerHealth).toHaveBeenCalledOnce()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.register.skipped', {
      appId: '9',
      reason: 'already-registered',
      message: 'campaign already registered',
    })
    expect(fixtures.loggerMock.warn).not.toHaveBeenCalled()
  })

  it('registerCampaign includes the tx id in the already-registered retry event', async () => {
    const failure = new LogicError(
      { txId: 'TX1', pc: 1, msg: 'campaign already registered', desc: 'desc', traces: [] },
      ['#pragma'],
      () => 0,
    )
    fixtures.sendRegisterMock.mockRejectedValueOnce(failure)

    await expect(transactions.registerCampaign(9n, fixtures.session)).resolves.toStrictEqual({
      txIds: [],
      appId: 9n,
      skipped: true,
      reason: 'already-registered',
    })
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.register.skipped', {
      appId: '9',
      reason: 'already-registered',
      message: failure.message,
      txId: 'TX1',
    })
  })

  it('registerCampaign surfaces other registration failures', async () => {
    fixtures.sendRegisterMock.mockRejectedValueOnce(new Error('not an official kasakame campaign'))

    await expect(transactions.registerCampaign(9n, fixtures.session)).rejects.toThrow('not an official kasakame campaign')
    expect(chainMocks.indexerHealth).not.toHaveBeenCalled()
    expect(fixtures.loggerMock.warn).toHaveBeenCalledWith('campaign.register.failed', {
      appId: '9',
      error: {
        type: 'contract',
        code: 'not-an-official-kasakame-campaign',
        message: 'not an official kasakame campaign',
        name: 'SdkError',
      },
    })
  })

  it('registerCampaign is a no-op when no registry is configured', async () => {
    fixtures.configureNoRegistry()

    await expect(transactions.registerCampaign(9n, fixtures.session)).resolves.toStrictEqual({
      txIds: [],
      appId: 9n,
      skipped: true,
      reason: 'no-registry',
    })

    expect(fixtures.sendRegisterMock).not.toHaveBeenCalled()
    expect(chainMocks.indexerHealth).not.toHaveBeenCalled()
    expect(fixtures.loggerMock.info).not.toHaveBeenCalled()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.register.skipped', {
      appId: '9',
      reason: 'no-registry',
    })
  })
})
