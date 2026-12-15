import { beforeEach, describe, expect, it } from 'vitest'
import { setSdkLogger } from '../runtime/log.js'
import { chainMocks } from '../test/chain.js'
import { configureTestSdk } from '../test/sdk.js'
import * as transactions from './index.js'
import * as fixtures from './test-fixtures.js'

beforeEach(() => {
  fixtures.resetMocks()
  configureTestSdk()
  setSdkLogger(fixtures.loggerMock)
})

describe('abortCampaign', () => {
  it('aborts an open campaign and settles the vault box', async () => {
    await transactions.abortCampaign(9n, fixtures.session)

    expect(fixtures.setSignerMock).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    expect(fixtures.sendAbortMock).toHaveBeenCalledOnce()
    const call = fixtures.sendAbortMock.mock.calls[0]?.[0]
    expect(call?.boxReferences).toHaveLength(1)
    expect(chainMocks.indexerHealth).toHaveBeenCalled()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.abort.requested', {
      appId: '9',
      sender: 'ADDRESS',
      minFee: '1000',
      extraFee: '1000',
    })
    const confirmed = fixtures.loggerMock.info.mock.calls.find(([event]) => event === 'campaign.abort.confirmed')?.[1]
    expect(confirmed).toMatchObject({
      appId: '9',
      sender: 'ADDRESS',
      txIds: ['CLIENT'],
      confirmedRound: '99',
    })
    expect(confirmed?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('warns when a non-skipped confirmation has no tx ids', async () => {
    fixtures.sendAbortMock.mockResolvedValueOnce({ txIds: [] })

    await transactions.abortCampaign(9n, fixtures.session)

    const warned = fixtures.loggerMock.warn.mock.calls.find(([event]) => event === 'campaign.abort.confirmed')?.[1]
    expect(warned).toMatchObject({ appId: '9', sender: 'ADDRESS', txIds: [] })
    expect(warned?.durationMs).toStrictEqual(expect.any(Number))
  })
})
