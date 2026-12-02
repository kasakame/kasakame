import { LogicError } from '@algorandfoundation/algokit-utils/types/logic-error'
import * as constants from '@kasakame/constants'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ClaimTree from '../claim-tree/index.js'
import * as transactions from './index.js'
import * as fixtures from './test-fixtures.js'

vi.mock('../runtime/log.js', async () => (await import('../runtime/test-fixtures.js')).runtimeLogModule)
vi.mock('../generated/CampaignClient.js', async () => (await import('./test-fixtures.js')).campaignClientModule)
vi.mock('../generated/ClaimsVaultClient.js', async () => (await import('./test-fixtures.js')).vaultClientModule)
vi.mock('../generated/RegistryClient.js', async () => (await import('./test-fixtures.js')).registryClientModule)
vi.mock('../runtime/config.js', async () => (await import('./test-fixtures.js')).runtimeConfigModule)
vi.mock('../runtime/indexer.js', async () => (await import('./test-fixtures.js')).runtimeIndexerModule)
vi.mock('../runtime/clock.js', async () => (await import('./test-fixtures.js')).runtimeClockModule)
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

beforeEach(fixtures.resetMocks)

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
      registered: true,
      registerTxIds: ['CLIENT'],
    })
    expect(result).not.toHaveProperty('registerError')
    expect(fixtures.sendCreateMock).toHaveBeenCalledOnce()
    expect(fixtures.sendRegisterMock).toHaveBeenCalledOnce()
    expect(fixtures.waitForIndexerCatchUpMock).toHaveBeenCalledOnce()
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

  it('createCampaign returns the app id when the post-send indexer wait fails', async () => {
    fixtures.waitForIndexerCatchUpMock.mockRejectedValueOnce(new Error('indexer unreachable'))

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
      registered: true,
      registerTxIds: ['CLIENT'],
    })
    expect(fixtures.waitForIndexerCatchUpMock).toHaveBeenCalledOnce()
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
      registered: false,
    })
    expect(result.registerError).toBeInstanceOf(transactions.SdkError)
    expect(result.registerError).toMatchObject({
      type: 'chain-state',
      code: 'not-an-official-kasakame-campaign',
      message: 'not an official kasakame campaign',
    })
    expect(fixtures.loggerMock.warn).toHaveBeenCalledWith('campaign.register.failed', {
      appId: '9',
      error: {
        type: 'chain-state',
        code: 'not-an-official-kasakame-campaign',
        message: 'not an official kasakame campaign',
        name: 'SdkError',
      },
    })
    expect(fixtures.loggerMock.warn).toHaveBeenCalledTimes(1)
    expect(fixtures.waitForIndexerCatchUpMock).toHaveBeenCalledOnce()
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

    expect(result.registerError).toMatchObject({
      type: 'chain-state',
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

    expect(result).toMatchObject({ registered: true })
    expect(result.registerError).toBeUndefined()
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

    expect(result).toMatchObject({ registered: true })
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

    expect(result.registered).toBe(false)
    expect(result.registerError).toMatchObject({
      type: 'chain-state',
      code: 'not-an-official-kasakame-campaign',
      message: 'not an official kasakame campaign',
    })
  })

  it('creates without registering when no registry is configured', async () => {
    fixtures.registryAppIdMock.mockReturnValue(0n)
    const result = await transactions.createCampaign(
      fixtures.session,
      'Title',
      'ipfs://meta',
      1_000_000n,
      BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS),
    )

    expect(result.registered).toBe(true)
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

  it('createCampaign rejects inputs outside the contract bounds', async () => {
    fixtures.fetchChainTimestampMock.mockResolvedValue(1_000n)
    const minDeadline = 1_000n + BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS)
    const maxDeadline = 1_000n + BigInt(constants.MAX_CAMPAIGN_DURATION_SECONDS)
    const cases: [string, string, bigint, bigint, RegExp][] = [
      ['', 'ipfs://meta', constants.MIN_GOAL_MICRO_ALGOS, minDeadline, /title is required/u],
      ['a'.repeat(constants.MAX_TITLE_BYTES + 1), 'ipfs://meta', constants.MIN_GOAL_MICRO_ALGOS, minDeadline, /title must be at most/u],
      [
        'Title',
        'a'.repeat(constants.MAX_METADATA_URI_BYTES + 1),
        constants.MIN_GOAL_MICRO_ALGOS,
        minDeadline,
        /metadata URI must be at most/u,
      ],
      ['Title', 'ipfs://meta', constants.MIN_GOAL_MICRO_ALGOS - 1n, minDeadline, /goal must be between/u],
      ['Title', 'ipfs://meta', constants.MAX_GOAL_MICRO_ALGOS + 1n, minDeadline, /goal must be between/u],
      ['Title', 'ipfs://meta', constants.MIN_GOAL_MICRO_ALGOS, minDeadline - 1n, /deadline must be between/u],
      ['Title', 'ipfs://meta', constants.MIN_GOAL_MICRO_ALGOS, maxDeadline + 1n, /deadline must be between/u],
    ]
    for (const [title, uri, goal, deadline, error] of cases) {
      await expect(transactions.createCampaign(fixtures.session, title, uri, goal, deadline)).rejects.toThrow(error)
    }
    expect(fixtures.sendCreateMock).not.toHaveBeenCalled()
    expect(fixtures.paymentMock).not.toHaveBeenCalled()
  })

  it('createCampaign accepts the inclusive contract bounds', async () => {
    fixtures.fetchChainTimestampMock.mockResolvedValue(1_000n)
    const title = 'a'.repeat(constants.MAX_TITLE_BYTES)
    const uri = 'a'.repeat(constants.MAX_METADATA_URI_BYTES)
    await transactions.createCampaign(
      fixtures.session,
      title,
      uri,
      constants.MIN_GOAL_MICRO_ALGOS,
      1_000n + BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS),
    )
    await transactions.createCampaign(
      fixtures.session,
      title,
      uri,
      constants.MAX_GOAL_MICRO_ALGOS,
      1_000n + BigInt(constants.MAX_CAMPAIGN_DURATION_SECONDS),
    )
    expect(fixtures.sendCreateMock).toHaveBeenCalledTimes(2)
  })
})
