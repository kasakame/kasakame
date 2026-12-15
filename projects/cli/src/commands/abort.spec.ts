import type * as Sdk from '@kasakame/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CliOptions } from '../options.js'
import { runAbort } from './abort.js'
import type { CommandContext } from './context.js'
import type { FakeContext } from './test-fixtures.js'
import { HEADER, WALLET, commandContext, commandContextWithoutAppId } from './test-fixtures.js'

const sdkMocks = vi.hoisted(() => ({
  fetchCampaignHeader: vi.fn<(...args: unknown[]) => unknown>(),
  fetchChainTimestamp: vi.fn<(...args: unknown[]) => unknown>(),
  abortCampaign: vi.fn<(...args: unknown[]) => unknown>(),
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
  sdkMocks.fetchCampaignHeader.mockResolvedValue({ ...HEADER, creator: 'BACKER', status: 'open', deadlineSeconds: 2_000n })
  sdkMocks.fetchChainTimestamp.mockResolvedValue(1_000n)
  sdkMocks.abortCampaign.mockResolvedValue({ txIds: ['ABORTTX'], confirmedRound: 99n })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('runAbort', () => {
  it('aborts an open campaign for its creator before the deadline', async () => {
    expect(await runAbort(ctx({ command: 'abort' }))).toBe(0)

    expect(sdkMocks.abortCampaign).toHaveBeenCalledWith(1n, WALLET)
    expect(console.log).toHaveBeenCalledWith('Aborted campaign 1; backers can now refund via the vault.')
    expect(console.log).toHaveBeenCalledWith('Confirmed in round 99.')
    expect(console.log).toHaveBeenCalledWith('Transaction: ABORTTX')
    expect(console.log).toHaveBeenCalledWith('Explorer: https://lora.algokit.io/testnet/tx/ABORTTX')
    expect(console.error).toHaveBeenCalledWith('Submitting: abort campaign 1…')
    expect(lastContext.session).toHaveBeenCalled()
  })

  it('prints the plan in a dry run without submitting', async () => {
    expect(await runAbort(ctx({ command: 'abort', dryRun: true }))).toBe(0)

    expect(sdkMocks.abortCampaign).not.toHaveBeenCalled()
    expect(console.log).toHaveBeenCalledWith('Would abort campaign 1 as BACKER.')
    expect(console.log).toHaveBeenCalledWith('Dry run: nothing submitted.')
    expect(lastContext.session).toHaveBeenCalled()
  })

  it('rejects a deleted campaign before opening the wallet', async () => {
    sdkMocks.fetchCampaignHeader.mockResolvedValue({ ...HEADER, creator: 'BACKER', deleted: true })

    await expect(runAbort(ctx({ command: 'abort' }))).rejects.toThrow('Campaign 1 has already been deleted')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('rejects a non-open campaign before opening the wallet', async () => {
    sdkMocks.fetchCampaignHeader.mockResolvedValue({ ...HEADER, creator: 'BACKER', status: 'failed' })

    await expect(runAbort(ctx({ command: 'abort' }))).rejects.toThrow('Campaign 1 is not open')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('rejects a campaign at or past its deadline before opening the wallet', async () => {
    sdkMocks.fetchChainTimestamp.mockResolvedValue(2_000n)

    await expect(runAbort(ctx({ command: 'abort' }))).rejects.toThrow('Campaign 1 has already passed its deadline')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('rejects a wallet that did not create the campaign', async () => {
    sdkMocks.fetchCampaignHeader.mockResolvedValue({ ...HEADER, creator: 'CREATOR', deadlineSeconds: 2_000n })

    await expect(runAbort(ctx({ command: 'abort' }))).rejects.toThrow('Campaign 1 was created by CREATOR; only the creator can abort')
    expect(sdkMocks.abortCampaign).not.toHaveBeenCalled()
  })

  it('propagates a failed abort', async () => {
    sdkMocks.abortCampaign.mockRejectedValue(new Error('rejected'))

    await expect(runAbort(ctx({ command: 'abort' }))).rejects.toThrow('rejected')
    expect(lastContext.session).toHaveBeenCalled()
  })

  it('requires an app id', async () => {
    await expect(
      runAbort(commandContextWithoutAppId({ command: 'abort', network: 'testnet', signer: 'mnemonic', dryRun: false })),
    ).rejects.toThrow('abort requires exactly one app id')
  })
})
