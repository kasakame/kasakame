import type * as Sdk from '@kasakame/sdk'
import { SdkError } from '@kasakame/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CliOptions } from '../options.js'
import type { CommandContext } from './context.js'
import { runSettleOpen } from './settle-open.js'
import type { FakeContext } from './test-fixtures.js'
import {
  HEADER,
  VAULT_CLAIMED,
  VAULT_FAILED,
  VAULT_OPEN,
  WALLET,
  commandContext,
  commandContextWithoutAppId,
  vaultBox,
} from './test-fixtures.js'

const sdkMocks = vi.hoisted(() => ({
  fetchCampaignHeader: vi.fn<(...args: unknown[]) => unknown>(),
  fetchChainTimestamp: vi.fn<(...args: unknown[]) => unknown>(),
  campaignStatus: vi.fn<(...args: unknown[]) => unknown>(),
  fetchVaultBox: vi.fn<(...args: unknown[]) => unknown>(),
  settleOpen: vi.fn<(...args: unknown[]) => unknown>(),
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
  sdkMocks.fetchVaultBox.mockResolvedValue(vaultBox(VAULT_OPEN))
  sdkMocks.settleOpen.mockResolvedValue({ txIds: ['SETTLETX'], confirmedRound: 99n })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('runSettleOpen', () => {
  it('settles an open campaign in one session', async () => {
    expect(await runSettleOpen(ctx({ command: 'settle-open' }))).toBe(0)

    expect(sdkMocks.settleOpen).toHaveBeenCalledWith(1n, WALLET)
    expect(console.error).toHaveBeenCalledWith('Submitting: settle open campaign 1…')
    expect(console.log).toHaveBeenCalledWith('Settled campaign 1 as failed; backers can now refund through the vault.')
    expect(lastContext.session).toHaveBeenCalled()
  })

  it('prints the plan in a dry run without submitting', async () => {
    expect(await runSettleOpen(ctx({ command: 'settle-open', dryRun: true }))).toBe(0)

    expect(sdkMocks.settleOpen).not.toHaveBeenCalled()
    expect(console.log).toHaveBeenCalledWith('Would settle campaign 1 as failed.')
    expect(console.log).toHaveBeenCalledWith('Dry run: nothing submitted.')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('rejects a deleted campaign before opening the wallet', async () => {
    sdkMocks.fetchCampaignHeader.mockResolvedValue({ ...HEADER, deleted: true })

    await expect(runSettleOpen(ctx({ command: 'settle-open' }))).rejects.toThrow(
      'Campaign 1 was already deleted; deleting a failed campaign settles its vault box',
    )
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('rejects a successful campaign before opening the wallet', async () => {
    sdkMocks.campaignStatus.mockReturnValue('successful')

    await expect(runSettleOpen(ctx({ command: 'settle-open' }))).rejects.toThrow('Campaign 1 reached its goal; there is nothing to settle')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('rejects an open campaign before vault checks', async () => {
    sdkMocks.campaignStatus.mockReturnValue('open')

    await expect(runSettleOpen(ctx({ command: 'settle-open' }))).rejects.toThrow('Campaign 1 is still open; there is nothing to settle')
    expect(sdkMocks.fetchVaultBox).not.toHaveBeenCalled()
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('rejects a campaign without a vault box', async () => {
    sdkMocks.fetchVaultBox.mockRejectedValue(new SdkError('lookup', 'missing', { code: 'vault-box-missing' }))

    await expect(runSettleOpen(ctx({ command: 'settle-open' }))).rejects.toThrow('Campaign 1 has no vault box; there is nothing to settle')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('propagates other vault box failures', async () => {
    sdkMocks.fetchVaultBox.mockRejectedValue(new Error('offline'))

    await expect(runSettleOpen(ctx({ command: 'settle-open' }))).rejects.toThrow('offline')
  })

  it('rejects a box that is already settled', async () => {
    sdkMocks.fetchVaultBox.mockResolvedValue(vaultBox(VAULT_FAILED))

    await expect(runSettleOpen(ctx({ command: 'settle-open' }))).rejects.toThrow('Campaign 1 is already settled; backers can refund it')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('rejects a box that is not open', async () => {
    sdkMocks.fetchVaultBox.mockResolvedValue(vaultBox(VAULT_CLAIMED))

    await expect(runSettleOpen(ctx({ command: 'settle-open' }))).rejects.toThrow('Campaign 1 was not failed; there is nothing to settle')
    expect(lastContext.session).not.toHaveBeenCalled()
  })

  it('propagates a failed settlement', async () => {
    sdkMocks.settleOpen.mockRejectedValue(new Error('rejected'))

    await expect(runSettleOpen(ctx({ command: 'settle-open' }))).rejects.toThrow('rejected')
    expect(lastContext.session).toHaveBeenCalled()
  })

  it('requires an app id', async () => {
    await expect(
      runSettleOpen(commandContextWithoutAppId({ command: 'settle-open', network: 'testnet', signer: 'mnemonic', dryRun: false })),
    ).rejects.toThrow('settle-open requires exactly one app id')
  })
})
