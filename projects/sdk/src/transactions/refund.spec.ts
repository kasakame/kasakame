import { LogicError } from '@algorandfoundation/algokit-utils/types/logic-error'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ClaimTree from '../claim-tree/index.js'
import { SdkError } from '../errors.js'
import { rotateIndexer } from '../runtime/config.js'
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

describe('refund', () => {
  it('refund routes through the campaign while the box is open', async () => {
    fixtures.campaignBoxValueMock.mockResolvedValue(new Uint8Array(65).fill(1))
    await transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })

    expect(fixtures.setSignerMock).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    expect(fixtures.paramsCampaignRefundMock).toHaveBeenCalledOnce()
    expect(fixtures.paramsVaultRefundMock).not.toHaveBeenCalled()
    expect(fixtures.composerSendMock).toHaveBeenCalledOnce()
    expect(fixtures.loadTreeMock.mock.calls[0]?.[3]).toStrictEqual({ vaultFallback: false })
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('refund.requested', {
      appId: '9',
      sender: 'ADDRESS',
      position: 0,
      amount: '1000000',
      route: 'campaign',
      minFee: '1000',
      extraFee: '4000',
    })
    const confirmed = fixtures.loggerMock.info.mock.calls.find(([event]) => event === 'refund.confirmed')?.[1]
    expect(confirmed).toMatchObject({ appId: '9', sender: 'ADDRESS', txIds: ['GROUP'], position: 0 })
    expect(confirmed?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('scales the refund fee with the tree size', async () => {
    fixtures.loadTreeMock.mockResolvedValue({ leaves: Array.from({ length: 100 }, () => new Uint8Array(32)), raised: 0n })
    fixtures.campaignBoxValueMock.mockResolvedValue(new Uint8Array(65).fill(1))
    await transactions.refundGroup(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })

    const call = fixtures.paramsCampaignRefundMock.mock.calls[0]?.[0]
    expect(call).toMatchObject({ extraFee: { amountInMicroAlgo: 7_000n } })
  })

  it('refund routes straight to the vault once settled', async () => {
    const box = new Uint8Array(65)
    box[56] = 2
    fixtures.campaignBoxValueMock.mockResolvedValue(box)
    await transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })

    expect(fixtures.setSignerMock).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    expect(fixtures.paramsVaultRefundMock).toHaveBeenCalledOnce()
    expect(fixtures.paramsCampaignRefundMock).not.toHaveBeenCalled()
    expect(fixtures.loadTreeMock.mock.calls[0]?.[3]).toStrictEqual({ vaultFallback: true })
    const call = fixtures.paramsVaultRefundMock.mock.calls[0]?.[0]
    expect(call).toMatchObject({ appReferences: [9n], extraFee: { amountInMicroAlgo: 3_000n } })
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('refund.requested', {
      appId: '9',
      sender: 'ADDRESS',
      position: 0,
      amount: '1000000',
      route: 'vault',
      minFee: '1000',
      extraFee: '3000',
    })
  })

  it('refund routes through the campaign when no box exists yet', async () => {
    fixtures.campaignBoxValueMock.mockRejectedValue(new Error('box not found'))
    await transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })

    expect(fixtures.paramsCampaignRefundMock).toHaveBeenCalledOnce()
  })

  it('refund propagates a non-404 box read error', async () => {
    fixtures.campaignBoxValueMock.mockRejectedValue(new Error('timeout'))

    await expect(transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })).rejects.toThrow(
      'timeout',
    )
    expect(fixtures.paramsCampaignRefundMock).not.toHaveBeenCalled()
    expect(fixtures.paramsVaultRefundMock).not.toHaveBeenCalled()
  })

  it('refundGroup returns the built transactions without a group id and without sending', async () => {
    fixtures.campaignBoxValueMock.mockResolvedValue(new Uint8Array(65).fill(1))
    const built = [{ txn: { group: new Uint8Array(32) }, signer: 'signer' }]
    fixtures.composerBuildMock.mockResolvedValue({ transactions: built })

    const group = await transactions.refundGroup(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })
    expect(group).toBe(built)
    expect(built[0]?.txn.group).toBeUndefined()
    expect(fixtures.paramsCampaignRefundMock).toHaveBeenCalledOnce()
    expect(fixtures.composerSendMock).not.toHaveBeenCalled()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('refund.prepared', {
      appId: '9',
      txCount: 1,
      route: 'campaign',
    })
  })

  it('refundGroup classifies and logs buildRefundGroup and composer build failures', async () => {
    fixtures.campaignBoxValueMock.mockResolvedValue(new Uint8Array(65).fill(1))
    fixtures.loadTreeMock.mockRejectedValueOnce(new Error('boom'))

    const prep = await transactions
      .refundGroup(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })
      .catch((error: unknown) => error)
    expect(prep).toBeInstanceOf(SdkError)
    expect(prep).toMatchObject({ type: 'unknown', operation: 'refund', appId: 9n, message: 'boom' })
    expect(fixtures.loggerMock.error).toHaveBeenCalledWith('refund.failed', {
      appId: '9',
      error: { type: 'unknown', message: 'boom', name: 'SdkError' },
    })

    fixtures.loggerMock.error.mockClear()
    fixtures.composerBuildMock.mockRejectedValueOnce(new Error('build failed'))
    const build = await transactions
      .refundGroup(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })
      .catch((error: unknown) => error)
    expect(build).toBeInstanceOf(SdkError)
    expect(build).toMatchObject({ type: 'unknown', operation: 'refund', appId: 9n, message: 'build failed' })
    expect(fixtures.loggerMock.error).toHaveBeenCalledWith('refund.failed', {
      appId: '9',
      error: { type: 'unknown', message: 'build failed', name: 'SdkError' },
    })
  })

  it('refundGroup binds the signer, client, and composer to the rotated client after reads', async () => {
    const { first, second } = fixtures.configureTwoClientSdk()
    fixtures.campaignBoxValueMock.mockResolvedValue(new Uint8Array(65).fill(1))
    const firstSigner = vi.spyOn(first.account, 'setSigner')
    const secondSigner = vi.spyOn(second.account, 'setSigner')
    const firstGroup = vi.spyOn(first.send, 'newGroup')
    const secondGroup = vi.spyOn(second.send, 'newGroup')
    fixtures.loadTreeMock.mockImplementationOnce(() => {
      rotateIndexer()
      return Promise.resolve({ leaves: Array.from({ length: 4 }, () => new Uint8Array(32)), raised: 0n })
    })

    await transactions.refundGroup(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })

    expect(firstSigner).not.toHaveBeenCalled()
    expect(secondSigner).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    expect(fixtures.campaignClientAlgorandMock).toHaveBeenCalledWith(second)
    expect(firstGroup).not.toHaveBeenCalled()
    expect(secondGroup).toHaveBeenCalledOnce()
  })

  it('refundGroup uses the rotated vault client on the vault route', async () => {
    const { second } = fixtures.configureTwoClientSdk()
    fixtures.campaignBoxValueMock.mockResolvedValue(fixtures.vaultBox(500n, 0n, 2))
    const secondSigner = vi.spyOn(second.account, 'setSigner')
    fixtures.loadTreeMock.mockImplementationOnce(() => {
      rotateIndexer()
      return Promise.resolve({ leaves: Array.from({ length: 4 }, () => new Uint8Array(32)), raised: 0n })
    })

    await transactions.refundGroup(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })

    expect(secondSigner).toHaveBeenCalledWith('ADDRESS', fixtures.session.signer)
    expect(fixtures.vaultClientAlgorandMock).toHaveBeenLastCalledWith(second)
    expect(fixtures.campaignClientAlgorandMock).not.toHaveBeenCalled()
  })

  it('refundGroup throws a typed failure when the session is not configured', async () => {
    resetTestSdk()

    const failure = await transactions
      .refundGroup(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })
      .catch((error: unknown) => error)

    expect(failure).toMatchObject({ type: 'validation', code: 'sdk-not-configured', operation: 'refund', appId: 9n })
  })

  it('refund retries through the vault when the campaign settles mid-send', async () => {
    fixtures.campaignBoxValueMock
      .mockResolvedValueOnce(fixtures.vaultBox(500n, 0n, 1))
      .mockResolvedValueOnce(fixtures.vaultBox(500n, 0n, 2))
    fixtures.composerSendMock
      .mockRejectedValueOnce(new Error('campaign is not open'))
      .mockResolvedValueOnce({ confirmations: [{ confirmedRound: 99n }], txIds: ['GROUP'] })

    await transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })

    expect(fixtures.paramsCampaignRefundMock).toHaveBeenCalledOnce()
    expect(fixtures.paramsVaultRefundMock).toHaveBeenCalledOnce()
    expect(fixtures.campaignBoxValueMock).toHaveBeenCalledTimes(2)
    expect(chainMocks.indexerHealth).toHaveBeenCalled()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('refund.reroute', {
      appId: '9',
      type: 'contract',
      code: 'campaign-is-not-open',
      message: 'campaign is not open',
      position: 0,
      amount: '1000000',
    })
    expect(fixtures.loggerMock.warn).not.toHaveBeenCalled()
  })

  it('includes the tx id in the refund reroute event', async () => {
    const failure = new LogicError({ txId: 'TX1', pc: 1, msg: 'campaign is not open', desc: 'desc', traces: [] }, ['#pragma'], () => 0)
    fixtures.campaignBoxValueMock
      .mockResolvedValueOnce(fixtures.vaultBox(500n, 0n, 1))
      .mockResolvedValueOnce(fixtures.vaultBox(500n, 0n, 2))
    fixtures.composerSendMock
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce({ confirmations: [{ confirmedRound: 99n }], txIds: ['GROUP'] })

    await transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })

    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('refund.reroute', {
      appId: '9',
      type: 'contract',
      code: 'campaign-is-not-open',
      message: failure.message,
      txId: 'TX1',
      position: 0,
      amount: '1000000',
    })
  })

  it('refund retries through the vault when the campaign app disappears mid-send', async () => {
    fixtures.campaignBoxValueMock
      .mockResolvedValueOnce(fixtures.vaultBox(500n, 0n, 1))
      .mockResolvedValueOnce(fixtures.vaultBox(500n, 0n, 2))
    fixtures.composerSendMock
      .mockRejectedValueOnce(new Error('application 123 not found'))
      .mockResolvedValueOnce({ confirmations: [{ confirmedRound: 99n }], txIds: ['GROUP'] })

    await transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })

    expect(fixtures.paramsCampaignRefundMock).toHaveBeenCalledOnce()
    expect(fixtures.paramsVaultRefundMock).toHaveBeenCalledOnce()
  })

  it('refund reroutes through the vault when creator aborts before the deadline', async () => {
    fixtures.campaignBoxValueMock
      .mockResolvedValueOnce(fixtures.vaultBox(500n, 0n, 1))
      .mockResolvedValueOnce(fixtures.vaultBox(500n, 0n, 2))
      .mockResolvedValueOnce(fixtures.vaultBox(500n, 0n, 2))
    fixtures.composerSendMock
      .mockRejectedValueOnce(new Error('deadline has not passed'))
      .mockResolvedValueOnce({ confirmations: [{ confirmedRound: 99n }], txIds: ['GROUP'] })

    await transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })

    expect(fixtures.paramsCampaignRefundMock).toHaveBeenCalledOnce()
    expect(fixtures.paramsVaultRefundMock).toHaveBeenCalledOnce()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('refund.reroute', {
      appId: '9',
      type: 'contract',
      code: 'deadline-has-not-passed',
      message: 'deadline has not passed',
      position: 0,
      amount: '1000000',
    })
  })

  it('refund does not reroute on deadline-has-not-passed when the vault box is still open', async () => {
    fixtures.campaignBoxValueMock
      .mockResolvedValueOnce(fixtures.vaultBox(500n, 0n, 1))
      .mockResolvedValueOnce(fixtures.vaultBox(500n, 0n, 1))
    fixtures.composerSendMock.mockRejectedValueOnce(new Error('deadline has not passed'))

    await expect(
      transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) }),
    ).rejects.toMatchObject({ type: 'contract', code: 'deadline-has-not-passed' })

    expect(fixtures.paramsCampaignRefundMock).toHaveBeenCalledOnce()
    expect(fixtures.paramsVaultRefundMock).not.toHaveBeenCalled()
  })

  it('refund preserves deadline-has-not-passed when the reroute vault-box check fails', async () => {
    fixtures.campaignBoxValueMock.mockResolvedValueOnce(fixtures.vaultBox(500n, 0n, 1)).mockRejectedValueOnce(new Error('rpc down'))
    fixtures.composerSendMock.mockRejectedValueOnce(new Error('deadline has not passed'))

    await expect(
      transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) }),
    ).rejects.toMatchObject({ type: 'contract', code: 'deadline-has-not-passed' })

    expect(fixtures.paramsCampaignRefundMock).toHaveBeenCalledOnce()
    expect(fixtures.paramsVaultRefundMock).not.toHaveBeenCalled()
  })

  it('refund surfaces a second routing failure', async () => {
    fixtures.campaignBoxValueMock.mockResolvedValue(fixtures.vaultBox(500n, 0n, 1))
    fixtures.composerSendMock.mockRejectedValue(new Error('campaign is not open'))

    await expect(transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })).rejects.toThrow(
      'campaign is not open',
    )
    expect(fixtures.composerSendMock).toHaveBeenCalledTimes(2)
    expect(fixtures.loggerMock.warn).toHaveBeenCalledWith('refund.failed', {
      appId: '9',
      error: {
        type: 'contract',
        code: 'campaign-is-not-open',
        message: 'campaign is not open',
        name: 'SdkError',
      },
    })
  })

  it('refund does not retry a non-routing failure', async () => {
    fixtures.campaignBoxValueMock.mockResolvedValue(fixtures.vaultBox(500n, 0n, 2))
    fixtures.composerSendMock.mockRejectedValueOnce(new Error('campaign is not refundable'))

    await expect(transactions.refund(9n, fixtures.session, { position: 0, amount: 1_000_000n, txidHex: 'ab'.repeat(32) })).rejects.toThrow(
      'campaign is not refundable',
    )
    expect(fixtures.composerSendMock).toHaveBeenCalledOnce()
  })
})
