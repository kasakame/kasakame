import type * as Sdk from '@kasakame/sdk'
import { SdkError } from '@kasakame/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CliOptions } from '../options.js'
import type { CommandContext } from './context.js'
import { runRefund } from './refund.js'
import type { FakeContext } from './test-fixtures.js'
import { HEADER, VAULT_FAILED, VAULT_OPEN, WALLET, commandContext, commandContextWithoutAppId, leaf, vaultBox } from './test-fixtures.js'

const sdkMocks = vi.hoisted(() => ({
  fetchCampaignHeader: vi.fn<(...args: unknown[]) => unknown>(),
  fetchChainTimestamp: vi.fn<(...args: unknown[]) => unknown>(),
  campaignStatus: vi.fn<(...args: unknown[]) => unknown>(),
  fetchMyLeaves: vi.fn<(...args: unknown[]) => unknown>(),
  fetchVaultBoxOrUndefined: vi.fn<(...args: unknown[]) => unknown>(),
  fetchVaultConfig: vi.fn<(...args: unknown[]) => unknown>(),
  refund: vi.fn<(...args: unknown[]) => unknown>(),
}))

let lastContext: FakeContext

function ctx(overrides: Partial<CliOptions> = {}): CommandContext {
  lastContext = commandContext(overrides)
  return lastContext
}

vi.mock('@kasakame/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof Sdk>()
  return { ...actual, ...sdkMocks }
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  sdkMocks.fetchCampaignHeader.mockResolvedValue(HEADER)
  sdkMocks.fetchChainTimestamp.mockResolvedValue(2_000n)
  sdkMocks.campaignStatus.mockReturnValue('failed')
  sdkMocks.fetchMyLeaves.mockResolvedValue([leaf(0, 1_500_000n), leaf(1, 1n)])
  sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValue(vaultBox(VAULT_FAILED))
  sdkMocks.fetchVaultConfig.mockResolvedValue({ window: 86_400n, registryAppId: 1n, sweepTarget: 'SWEEP' })
  sdkMocks.refund.mockResolvedValue({ txIds: ['REFUNDTX'], confirmedRound: 99n })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('runRefund', () => {
  it('refunds every live pledge in one session', async () => {
    expect(await runRefund(ctx({ all: true }))).toBe(0)

    expect(sdkMocks.fetchCampaignHeader).toHaveBeenCalledWith(1n)
    expect(sdkMocks.campaignStatus).toHaveBeenCalledWith(HEADER, 2_000n)
    expect(sdkMocks.fetchMyLeaves).toHaveBeenCalledWith(1n, 'BACKER')
    expect(sdkMocks.refund).toHaveBeenCalledTimes(2)
    expect(sdkMocks.refund).toHaveBeenNthCalledWith(1, 1n, WALLET, leaf(0, 1_500_000n))
    expect(sdkMocks.refund).toHaveBeenNthCalledWith(2, 1n, WALLET, leaf(1, 1n))
    expect(console.log).toHaveBeenCalledWith('Refunded pledge #0 (1.5 ALGO).')
    expect(console.log).toHaveBeenCalledWith('Refunded pledge #1 (0.000001 ALGO).')
    expect(console.log).toHaveBeenCalledWith('Refunded 2 pledges.')
    expect(console.error).toHaveBeenCalledWith('2 pledges selected; each is a separate transaction.')
    expect(console.error).toHaveBeenCalledWith('Submitting: refund pledge #0 (1.5 ALGO)…')
    expect(lastContext.session).toHaveBeenCalled()
  })

  it('announces the wallet approval for the wallet signer', async () => {
    expect(await runRefund(ctx({ signer: 'wallet', all: true }))).toBe(0)
    expect(console.error).toHaveBeenCalledWith('2 pledges selected; your wallet asks for approval on each one.')
    expect(console.error).toHaveBeenCalledWith('Waiting for wallet approval: refund pledge #0 (1.5 ALGO)…')
  })

  it('refunds one selected pledge', async () => {
    expect(await runRefund(ctx({ pledge: 1 }))).toBe(0)

    expect(sdkMocks.refund).toHaveBeenCalledTimes(1)
    expect(sdkMocks.refund).toHaveBeenCalledWith(1n, WALLET, leaf(1, 1n))
    expect(console.log).toHaveBeenCalledWith('Refunded pledge #1 (0.000001 ALGO).')
  })

  it('prints planned refunds in a dry run without submitting', async () => {
    sdkMocks.fetchMyLeaves.mockResolvedValue([leaf(0, 1_000_000n)])

    expect(await runRefund(ctx({ dryRun: true }))).toBe(0)

    expect(sdkMocks.refund).not.toHaveBeenCalled()
    expect(console.log).toHaveBeenCalledWith('Would refund pledge #0 (1 ALGO).')
    expect(console.log).toHaveBeenCalledWith('Dry run: 1 pledge would be refunded.')
    expect(lastContext.session).toHaveBeenCalled()
  })

  it('keeps going after a failed pledge and exits non-zero', async () => {
    sdkMocks.refund.mockRejectedValueOnce(new Error('rejected')).mockResolvedValueOnce({ txIds: ['REFUNDTX'], confirmedRound: 99n })

    expect(await runRefund(ctx({ all: true }))).toBe(1)

    expect(sdkMocks.refund).toHaveBeenCalledTimes(2)
    expect(console.error).toHaveBeenCalledWith('Pledge #0 failed: Transaction rejected in the wallet.')
    expect(console.error).toHaveBeenCalledWith('Refunded 1 of 2 pledges; 1 failed.')
  })

  it('reports a non-Error failure', async () => {
    sdkMocks.refund.mockRejectedValue('rejected')

    expect(await runRefund(ctx({ all: true }))).toBe(1)
    expect(console.error).toHaveBeenCalledWith('Pledge #0 failed: Could not refund the pledges. Please try again.')
  })

  it('prints full failure detail per leaf at debug level', async () => {
    sdkMocks.refund.mockRejectedValue(
      new SdkError('wallet', 'Transaction rejected by user', { operation: 'refund', appId: 1n, txId: 'TX0' }),
    )

    expect(await runRefund(ctx({ all: true, logLevel: 'debug' }))).toBe(1)
    expect(console.error).toHaveBeenCalledWith('Pledge #0 failed: Transaction rejected in the wallet.')
    expect(console.error).toHaveBeenCalledWith('Pledge #1 failed: Transaction rejected in the wallet.')
    expect(console.error).toHaveBeenCalledWith('[detail] type=wallet operation=refund appId=1 txId=TX0')
    expect(console.error).toHaveBeenCalledWith('[detail] message: Transaction rejected by user')
  })

  it('prints non-Error detail at debug level', async () => {
    sdkMocks.refund.mockRejectedValue('rejected')

    expect(await runRefund(ctx({ all: true, logLevel: 'debug' }))).toBe(1)
    expect(console.error).toHaveBeenCalledWith('[detail] rejected')
  })

  it('reports no live pledges', async () => {
    sdkMocks.fetchMyLeaves.mockResolvedValue([])

    expect(await runRefund(ctx())).toBe(0)

    expect(sdkMocks.refund).not.toHaveBeenCalled()
    expect(console.log).toHaveBeenCalledWith('No live pledges to refund from campaign 1.')
    expect(lastContext.session).toHaveBeenCalled()
  })

  it('propagates a fetch failure', async () => {
    sdkMocks.fetchMyLeaves.mockRejectedValue(new Error('indexer down'))

    await expect(runRefund(ctx())).rejects.toThrow('indexer down')
  })

  it('rejects an open campaign before opening the wallet', async () => {
    sdkMocks.campaignStatus.mockReturnValue('open')

    await expect(runRefund(ctx())).rejects.toThrow('Campaign 1 is still open; use `kasakame withdraw` before the deadline')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('rejects a successful campaign before opening the wallet', async () => {
    sdkMocks.campaignStatus.mockReturnValue('successful')

    await expect(runRefund(ctx())).rejects.toThrow('Campaign 1 succeeded; there is nothing to refund')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('rejects a failed campaign without a vault box before opening the wallet', async () => {
    sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValue(undefined)

    await expect(runRefund(ctx())).rejects.toThrow('Campaign 1 has no vault box; there is nothing to refund')
    expect(lastContext.session).not.toHaveBeenCalled()
    expect(sdkMocks.refund).not.toHaveBeenCalled()
  })

  it('rejects a live cap-saturated campaign with an open vault box before opening the wallet', async () => {
    sdkMocks.fetchCampaignHeader.mockResolvedValue({ ...HEADER, deadlineSeconds: 10_000n })
    sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValue(vaultBox(VAULT_OPEN))

    await expect(runRefund(ctx())).rejects.toThrow(
      'Campaign 1 is not settled as failed yet; run `kasakame settle-open 1` first so backers can refund',
    )
    expect(lastContext.session).not.toHaveBeenCalled()
    expect(sdkMocks.refund).not.toHaveBeenCalled()
  })

  it('refunds a failed campaign with an open vault box after the deadline', async () => {
    sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValue(vaultBox(VAULT_OPEN))

    expect(await runRefund(ctx({ all: true }))).toBe(0)

    expect(sdkMocks.refund).toHaveBeenCalledTimes(2)
  })

  it('rejects an expired refund window before opening the wallet', async () => {
    sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValue(vaultBox(VAULT_FAILED, { settledAt: 1_000n }))
    sdkMocks.fetchVaultConfig.mockResolvedValue({ window: 500n, registryAppId: 1n, sweepTarget: 'SWEEP' })

    await expect(runRefund(ctx())).rejects.toThrow('The refund window has closed. Campaign 1 was refundable until 1970-01-01 00:25 UTC.')
    expect(lastContext.session).not.toHaveBeenCalled()
    expect(sdkMocks.refund).not.toHaveBeenCalled()
  })

  it('refunds a settled campaign inside its window', async () => {
    sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValue(vaultBox(VAULT_FAILED, { settledAt: 1_000n }))
    sdkMocks.fetchVaultConfig.mockResolvedValue({ window: 10_000n, registryAppId: 1n, sweepTarget: 'SWEEP' })

    expect(await runRefund(ctx({ all: true }))).toBe(0)

    expect(sdkMocks.refund).toHaveBeenCalledTimes(2)
    expect(lastContext.session).toHaveBeenCalled()
  })

  it('propagates other vault box failures', async () => {
    sdkMocks.fetchVaultBoxOrUndefined.mockRejectedValue(new Error('algod down'))

    await expect(runRefund(ctx())).rejects.toThrow('algod down')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('rejects an unknown campaign', async () => {
    sdkMocks.fetchCampaignHeader.mockRejectedValue(new SdkError('lookup', 'not found', { code: 'campaign-not-found' }))

    await expect(runRefund(ctx())).rejects.toThrow('Campaign 1 not found')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('turns a missing campaign into a clear error', async () => {
    sdkMocks.fetchCampaignHeader.mockRejectedValue(new SdkError('lookup', 'not found', { code: 'campaign-not-found' }))

    await expect(runRefund(ctx())).rejects.toThrow('Campaign 1 not found on testnet')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('uses the typed not-found code for a missing campaign', async () => {
    sdkMocks.fetchCampaignHeader.mockRejectedValue(new SdkError('lookup', 'not found', { code: 'campaign-not-indexed' }))

    await expect(runRefund(ctx())).rejects.toThrow('Campaign 1 not found on testnet')
  })

  it('keeps unexpected indexer errors', async () => {
    sdkMocks.fetchCampaignHeader.mockRejectedValue(new Error('indexer down'))

    await expect(runRefund(ctx())).rejects.toThrow('indexer down')
  })

  it('requires an app id', async () => {
    await expect(
      runRefund(commandContextWithoutAppId({ command: 'refund', network: 'testnet', signer: 'mnemonic', dryRun: false })),
    ).rejects.toThrow('refund requires exactly one app id')
  })
})
