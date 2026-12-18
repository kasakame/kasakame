import { LogicError } from '@algorandfoundation/algokit-utils/types/logic-error'
import * as constants from '@kasakame/constants'
import assert from 'node:assert/strict'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ClaimTree from '../claim-tree/index.js'
import { SdkError } from '../errors.js'
import { setSdkLogger } from '../runtime/log.js'
import { chainMocks } from '../test/chain.js'
import { configureTestSdk } from '../test/sdk.js'
import * as transactions from './index.js'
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

describe('createCampaign', () => {
  it('createCampaign runs create then register (nothing funded)', async () => {
    const result = await transactions.createCampaign(
      fixtures.session,
      'Title',
      'ipfs://meta',
      1_000_000n,
      BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS),
    )
    expect(result).toStrictEqual({
      txIds: ['CREATE'],
      confirmedRound: 99n,
      appId: 9n,
      appAddress: 'ESCROW',
      registration: { ok: true, txIds: ['CLIENT'] },
    })
    expect(fixtures.sendCreateMock).toHaveBeenCalledOnce()
    expect(fixtures.sendRegisterMock).toHaveBeenCalledOnce()
    expect(chainMocks.indexerHealth).toHaveBeenCalledOnce()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.create.requested', {
      creator: 'ADDRESS',
      title: 'Title',
      goalMicroAlgos: '1000000',
      deadlineSeconds: String(constants.MIN_CAMPAIGN_DURATION_SECONDS),
      metadataUri: 'ipfs://meta',
      minFee: '1000',
      extraFee: '0',
    })
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.register.requested', {
      appId: '9',
      sender: 'ADDRESS',
      minFee: '1000',
      extraFee: '0',
    })
    const createConfirmed = fixtures.loggerMock.info.mock.calls.find(([event]) => event === 'campaign.create.created')?.[1]
    expect(createConfirmed).toMatchObject({
      appId: '9',
      sender: 'ADDRESS',
      txIds: ['CREATE'],
      confirmedRound: '99',
      appAddress: 'ESCROW',
    })
    expect(createConfirmed?.durationMs).toStrictEqual(expect.any(Number))
    const registerConfirmed = fixtures.loggerMock.info.mock.calls.find(([event]) => event === 'campaign.register.registered')?.[1]
    expect(registerConfirmed).toMatchObject({
      appId: '9',
      sender: 'ADDRESS',
      txIds: ['CLIENT'],
      confirmedRound: '99',
    })
    expect(registerConfirmed?.durationMs).toStrictEqual(expect.any(Number))
    const completed = fixtures.loggerMock.info.mock.calls.find(([event]) => event === 'campaign.create.completed')?.[1]
    expect(completed).toMatchObject({
      appId: '9',
      appAddress: 'ESCROW',
      creator: 'ADDRESS',
      title: 'Title',
      goalMicroAlgos: '1000000',
      deadlineSeconds: String(constants.MIN_CAMPAIGN_DURATION_SECONDS),
      metadataUri: 'ipfs://meta',
      registered: true,
      createTxIds: ['CREATE'],
      registerTxIds: ['CLIENT'],
    })
    expect(completed?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('createCampaign forwards startsAtSeconds and hardCapMicroAlgos when provided', async () => {
    await transactions.createCampaign(fixtures.session, 'Scheduled', 'ipfs://meta', 1_000_000n, 200_000n, {
      startsAtSeconds: 50_000n,
      hardCapMicroAlgos: 5_000_000n,
    })
    expect(fixtures.sendCreateMock).toHaveBeenCalledWith({
      args: {
        vault: 2002n,
        title: new TextEncoder().encode('Scheduled'),
        metadataUri: new TextEncoder().encode('ipfs://meta'),
        goal: 1_000_000n,
        deadline: 200_000n,
        startsAt: 50_000n,
        hardCap: 5_000_000n,
      },
      appReferences: [2002n],
    })
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith(
      'campaign.create.requested',
      expect.objectContaining({ startsAtSeconds: '50000', hardCapMicroAlgos: '5000000' }),
    )
    expect(fixtures.loggerMock.info).toHaveBeenCalledWith(
      'campaign.create.completed',
      expect.objectContaining({ startsAtSeconds: '50000', hardCapMicroAlgos: '5000000' }),
    )
  })

  it('createCampaign returns the app id when the post-send indexer wait fails', async () => {
    chainMocks.algodStatus.mockResolvedValueOnce({ lastRound: 5n }).mockRejectedValueOnce(new Error('indexer unreachable'))

    const result = await transactions.createCampaign(
      fixtures.session,
      'Title',
      'ipfs://meta',
      1_000_000n,
      BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS),
    )

    expect(result).toStrictEqual({
      txIds: ['CREATE'],
      confirmedRound: 99n,
      appId: 9n,
      appAddress: 'ESCROW',
      registration: { ok: true, txIds: ['CLIENT'] },
    })
    expect(chainMocks.algodStatus).toHaveBeenCalledOnce()
  })

  it('returns the app id when registration fails', async () => {
    fixtures.sendRegisterMock.mockRejectedValueOnce(new Error('not an official kasakame campaign'))

    const result = await transactions.createCampaign(
      fixtures.session,
      'Title',
      'ipfs://meta',
      1_000_000n,
      BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS),
    )

    expect(result).toMatchObject({
      txIds: ['CREATE'],
      confirmedRound: 99n,
      appId: 9n,
      appAddress: 'ESCROW',
    })
    assert(!result.registration.ok)
    expect(result.registration.error).toBeInstanceOf(SdkError)
    expect(result.registration.error).toMatchObject({
      type: 'contract',
      code: 'not-an-official-kasakame-campaign',
      message: 'not an official kasakame campaign',
    })
    expect(fixtures.loggerMock.warn).toHaveBeenCalledWith('campaign.register.failed', {
      appId: '9',
      error: {
        type: 'contract',
        code: 'not-an-official-kasakame-campaign',
        message: 'not an official kasakame campaign',
        name: 'SdkError',
      },
    })
    expect(fixtures.loggerMock.warn).toHaveBeenCalledTimes(1)
    expect(chainMocks.indexerHealth).toHaveBeenCalledOnce()
  })

  it('keeps the registration tx id on the classified failure', async () => {
    const failure = new LogicError(
      { txId: 'TX1', pc: 1, msg: 'not an official kasakame campaign', desc: 'desc', traces: [] },
      ['#pragma'],
      () => 0,
    )
    fixtures.sendRegisterMock.mockRejectedValueOnce(failure)

    const result = await transactions.createCampaign(
      fixtures.session,
      'Title',
      'ipfs://meta',
      1_000_000n,
      BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS),
    )

    assert(!result.registration.ok)
    expect(result.registration.error).toMatchObject({
      type: 'contract',
      code: 'not-an-official-kasakame-campaign',
      txId: 'TX1',
      message: failure.message,
    })
  })

  it('treats an already-registered race during create as registered', async () => {
    fixtures.sendRegisterMock.mockRejectedValueOnce(new Error('campaign already registered'))

    const result = await transactions.createCampaign(
      fixtures.session,
      'Title',
      'ipfs://meta',
      1_000_000n,
      BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS),
    )

    expect(result.registration).toStrictEqual({ ok: true, skipped: true, reason: 'already-registered' })
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.register.skipped', {
      appId: '9',
      reason: 'already-registered',
      message: 'campaign already registered',
    })
    expect(fixtures.loggerMock.warn).not.toHaveBeenCalled()
  })

  it('includes the tx id when create-time registration races another registration', async () => {
    const failure = new LogicError(
      { txId: 'TX1', pc: 1, msg: 'campaign already registered', desc: 'desc', traces: [] },
      ['#pragma'],
      () => 0,
    )
    fixtures.sendRegisterMock.mockRejectedValueOnce(failure)

    const result = await transactions.createCampaign(
      fixtures.session,
      'Title',
      'ipfs://meta',
      1_000_000n,
      BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS),
    )

    expect(result.registration).toStrictEqual({ ok: true, skipped: true, reason: 'already-registered' })
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.register.skipped', {
      appId: '9',
      reason: 'already-registered',
      message: failure.message,
      txId: 'TX1',
    })
  })

  it('classifies a non-Error registration failure', async () => {
    fixtures.sendRegisterMock.mockRejectedValueOnce('not an official kasakame campaign')

    const result = await transactions.createCampaign(
      fixtures.session,
      'Title',
      'ipfs://meta',
      1_000_000n,
      BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS),
    )

    assert(!result.registration.ok)
    expect(result.registration.error).toMatchObject({
      type: 'contract',
      code: 'not-an-official-kasakame-campaign',
      message: 'not an official kasakame campaign',
    })
  })

  it('creates without registering when no registry is configured', async () => {
    fixtures.configureNoRegistry()
    const result = await transactions.createCampaign(
      fixtures.session,
      'Title',
      'ipfs://meta',
      1_000_000n,
      BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS),
    )

    expect(result.registration).toStrictEqual({ ok: true, skipped: true, reason: 'no-registry' })
    expect(fixtures.sendCreateMock).toHaveBeenCalledOnce()
    expect(fixtures.sendRegisterMock).not.toHaveBeenCalled()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.register.skipped', {
      appId: '9',
      reason: 'no-registry',
    })
  })

  it('createCampaign rejects a mismatched bundle before building create', async () => {
    fixtures.campaignProgramHashMock.mockReturnValue(new Uint8Array(32).fill(7))

    await expect(
      transactions.createCampaign(fixtures.session, 'Title', 'ipfs://meta', 1_000_000n, BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS)),
    ).rejects.toThrow(/expects Campaign program hash/u)
    expect(fixtures.sendCreateMock).not.toHaveBeenCalled()
    expect(fixtures.paymentMock).not.toHaveBeenCalled()
  })

  it('createCampaign forwards values to the contract without SDK preflight', async () => {
    await transactions.createCampaign(fixtures.session, '', 'ipfs://meta', 0n, 0n)
    expect(fixtures.sendCreateMock).toHaveBeenCalledOnce()
  })
})
