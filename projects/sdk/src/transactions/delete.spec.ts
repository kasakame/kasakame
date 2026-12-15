import * as constants from '@kasakame/constants'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ClaimTree from '../claim-tree/index.js'
import { SdkError } from '../errors.js'
import { setSdkLogger } from '../runtime/log.js'
import { chainMocks } from '../test/chain.js'
import { configureTestSdk, resetTestSdk } from '../test/sdk.js'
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

describe('deleteCampaign', () => {
  it('a campaign whose registration failed can still be deleted', async () => {
    fixtures.sendRegisterMock.mockRejectedValueOnce(new Error('not an official kasakame campaign'))
    const result = await transactions.createCampaign(
      fixtures.session,
      'Title',
      'ipfs://meta',
      1_000_000n,
      BigInt(constants.MIN_CAMPAIGN_DURATION_SECONDS),
    )

    await transactions.deleteCampaign(result.appId, fixtures.session)

    expect(fixtures.paramsUnregisterMock).toHaveBeenCalledOnce()
    expect(fixtures.composerAddMock).toHaveBeenCalledTimes(2)
    expect(fixtures.composerSendMock).toHaveBeenCalledOnce()
  })

  it('falls back to the vault Registry when the session has none', async () => {
    fixtures.configureNoRegistry()
    fixtures.vaultRegistryMock.mockResolvedValue(1_001n)
    await transactions.deleteCampaign(9n, fixtures.session)

    expect(fixtures.registryClientIdMock).toHaveBeenCalledWith(1_001n)
    expect(fixtures.paramsUnregisterMock).toHaveBeenCalledOnce()
    expect(fixtures.composerAddMock).toHaveBeenCalledTimes(2)
    expect(fixtures.composerSendMock).toHaveBeenCalledOnce()
  })

  it('skips unregister when the vault has no Registry', async () => {
    fixtures.configureNoRegistry()
    fixtures.vaultRegistryMock.mockResolvedValue(0n)
    await transactions.deleteCampaign(9n, fixtures.session)

    expect(fixtures.composerAddMock).toHaveBeenCalledTimes(1)
    expect(fixtures.paramsUnregisterMock).not.toHaveBeenCalled()
    expect(fixtures.composerSendMock).toHaveBeenCalledOnce()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.unregister.skipped', {
      appId: '9',
      reason: 'no-registry',
    })
  })

  it('fails without sending when the vault Registry is missing', async () => {
    fixtures.configureNoRegistry()
    fixtures.vaultRegistryMock.mockResolvedValue(undefined)

    const failure = await transactions.deleteCampaign(9n, fixtures.session).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'state', code: 'missing-registry', appId: 2002n, message: 'vault 2002 is missing registry' })
    expect(fixtures.composerSendMock).not.toHaveBeenCalled()
    expect(fixtures.loggerMock.error).toHaveBeenCalledWith('campaign.delete.failed', {
      appId: '9',
      unregister: false,
      error: {
        type: 'state',
        code: 'missing-registry',
        message: 'vault 2002 is missing registry',
        name: 'SdkError',
      },
    })
  })

  it('completes writes when confirmations carry no round', async () => {
    fixtures.composerSendMock.mockResolvedValue({ confirmations: [] })
    for (const mock of [fixtures.sendCancelPledgeMock, fixtures.sendClaimMock, fixtures.sendDeleteMock]) {
      mock.mockResolvedValue({ confirmation: {} })
    }
    fixtures.campaignBoxValueMock.mockResolvedValue(new Uint8Array(65).fill(1))

    await transactions.pledge(9n, fixtures.session, 1_000_000n)
    await transactions.cancelPledge(9n, fixtures.session, { position: 2, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })
    await transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })
    await transactions.claim(9n, fixtures.session)
    await transactions.deleteCampaign(9n, fixtures.session)
    expect(fixtures.composerSendMock).toHaveBeenCalled()
  })

  it('deleteCampaign settles, closes, and unregisters in one atomic group', async () => {
    await transactions.deleteCampaign(9n, fixtures.session)

    expect(fixtures.setSignerMock).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    expect(fixtures.paramsUnregisterMock).toHaveBeenCalledOnce()
    expect(fixtures.paramsPledgeMock).toHaveBeenCalledOnce()
    // Unregister first (references resolve while the app exists), delete second: one group, one approval.
    expect(fixtures.composerAddMock).toHaveBeenCalledTimes(2)
    expect(fixtures.composerSendMock).toHaveBeenCalledOnce()
    expect(chainMocks.indexerHealth).toHaveBeenCalledOnce()
    expect(fixtures.sendDeleteMock).not.toHaveBeenCalled()
    expect(fixtures.sendUnregisterMock).not.toHaveBeenCalled()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.unregister.requested', {
      appId: '9',
      sender: 'ADDRESS',
      registryAppId: '1001',
    })
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('campaign.delete.requested', {
      appId: '9',
      sender: 'ADDRESS',
      minFee: '1000',
      extraFee: '3000',
      unregister: true,
    })
    const unregistered = fixtures.loggerMock.info.mock.calls.find(([event]) => event === 'campaign.unregister.confirmed')?.[1]
    expect(unregistered).toMatchObject({
      appId: '9',
      sender: 'ADDRESS',
      registryAppId: '1001',
      txIds: ['GROUP'],
    })
    const confirmed = fixtures.loggerMock.info.mock.calls.find(([event]) => event === 'campaign.delete.confirmed')?.[1]
    expect(confirmed).toMatchObject({ appId: '9', sender: 'ADDRESS', txIds: ['GROUP'], unregister: true })
    expect(confirmed?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('classifies and logs a delete parameter build failure', async () => {
    fixtures.paramsUnregisterMock.mockRejectedValueOnce(new Error('boom'))

    const failure = await transactions.deleteCampaign(9n, fixtures.session).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'unknown', operation: 'deleteCampaign', appId: 9n, message: 'boom' })
    expect(fixtures.loggerMock.error).toHaveBeenCalledWith('campaign.delete.failed', {
      appId: '9',
      unregister: true,
      error: { type: 'unknown', message: 'boom', name: 'SdkError' },
    })
    expect(fixtures.composerSendMock).not.toHaveBeenCalled()
  })

  it('classifies a missing session config as a delete failure', async () => {
    resetTestSdk()
    setSdkLogger(fixtures.loggerMock)

    const failure = await transactions.deleteCampaign(9n, fixtures.session).catch((error: unknown) => error)

    expect(failure).toMatchObject({ type: 'validation', code: 'sdk-not-configured', operation: 'deleteCampaign', appId: 9n })
    expect(fixtures.loggerMock.warn).toHaveBeenCalledWith('campaign.delete.failed', expect.objectContaining({ appId: '9' }))
  })
})
