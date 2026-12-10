import type * as Sdk from '@kasakame/sdk'
import { SdkError } from '@kasakame/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCliLogLevel } from '../log.js'
import { runPledges } from './pledges.js'
import { HEADER, VALID_ADDRESS, WALLET, commandContext, leaf } from './test-fixtures.js'

const sdkMocks = vi.hoisted(() => ({
  fetchCampaignIds: vi.fn<(...args: unknown[]) => unknown>(),
  fetchCampaignHeader: vi.fn<(...args: unknown[]) => unknown>(),
  fetchChainTimestamp: vi.fn<(...args: unknown[]) => unknown>(),
  campaignStatus: vi.fn<(...args: unknown[]) => unknown>(),
  fetchMyLeaves: vi.fn<(...args: unknown[]) => unknown>(),
}))
const whoamiMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const mnemonicAddressMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())

vi.mock('@kasakame/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof Sdk>()
  return { ...actual, ...sdkMocks }
})
vi.mock('../auth/wallet/index.js', () => ({ whoami: whoamiMock }))
vi.mock('../auth/mnemonic/index.js', () => ({ mnemonicAddress: mnemonicAddressMock }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n]))
  sdkMocks.fetchCampaignHeader.mockResolvedValue(HEADER)
  sdkMocks.fetchChainTimestamp.mockResolvedValue(2_000n)
  sdkMocks.campaignStatus.mockReturnValue('open')
  sdkMocks.fetchMyLeaves.mockResolvedValue([leaf(0, 1_500_000n)])
  mnemonicAddressMock.mockResolvedValue(WALLET.address)
})

afterEach(() => {
  setCliLogLevel(undefined)
  vi.restoreAllMocks()
})

describe('runPledges', () => {
  it('lists a live pledge with the withdraw action', async () => {
    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.error).toHaveBeenCalledWith('Searching testnet for live pledges by BACKER…')
    expect(console.log).toHaveBeenCalledWith('Live pledges by BACKER on testnet:')
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^app id\s+title\s+status\s+deadline\s+pledge\s+amount\s+action$/u))
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+withdraw$/u))
  })

  it('lists every pledge with the same format', async () => {
    sdkMocks.fetchMyLeaves.mockResolvedValue([leaf(0, 500_000n), leaf(3, 1_000_000n)])

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+0\s+0\.5 ALGO\s+withdraw --pledge 0$/u),
    )
    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+3\s+1 ALGO\s+withdraw --pledge 3$/u),
    )
    expect(console.log).toHaveBeenCalledWith('Use --all to act on every pledge.')
  })

  it('lists a failed pledge with the refund action', async () => {
    sdkMocks.campaignStatus.mockReturnValue('failed')

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+failed\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+refund$/u))
  })

  it('marks each refundable pledge when several are live', async () => {
    sdkMocks.campaignStatus.mockReturnValue('failed')
    sdkMocks.fetchMyLeaves.mockResolvedValue([leaf(0, 500_000n), leaf(3, 1_000_000n)])

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^1\s+Title\s+failed\s+1970-01-01 00:16 UTC\s+0\s+0\.5 ALGO\s+refund --pledge 0$/u),
    )
    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^1\s+Title\s+failed\s+1970-01-01 00:16 UTC\s+3\s+1 ALGO\s+refund --pledge 3$/u),
    )
  })

  it('keeps every successful pledge visible with no action', async () => {
    sdkMocks.campaignStatus.mockReturnValue('successful')
    sdkMocks.fetchMyLeaves.mockResolvedValue([leaf(0, 500_000n), leaf(3, 1_000_000n)])

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+successful\s+1970-01-01 00:16 UTC\s+0\s+0\.5 ALGO\s+-$/u))
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+successful\s+1970-01-01 00:16 UTC\s+3\s+1 ALGO\s+-$/u))
  })

  it('lists a successful pledge with nothing to do', async () => {
    sdkMocks.campaignStatus.mockReturnValue('successful')

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+successful\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+-$/u))
  })

  it('keeps a deleted pledge visible with the refund window closed', async () => {
    sdkMocks.fetchCampaignHeader.mockResolvedValue({ ...HEADER, deleted: true })

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^1\s+Title\s+open, deleted\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+window closed$/u),
    )
  })

  it('keeps a deleted pledge refundable while its box is open', async () => {
    sdkMocks.fetchCampaignHeader.mockResolvedValue({ ...HEADER, deleted: true })
    sdkMocks.campaignStatus.mockReturnValue('failed')

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^1\s+Title\s+failed, deleted\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+refund$/u),
    )
  })

  it('reports no live pledges', async () => {
    sdkMocks.fetchMyLeaves.mockResolvedValue([])

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith('No live pledges by BACKER on testnet.')
  })

  it('shows a state-only view for an explicit address', async () => {
    expect(await runPledges(commandContext({ command: 'pledges', address: VALID_ADDRESS }))).toBe(0)

    expect(mnemonicAddressMock).not.toHaveBeenCalled()
    expect(whoamiMock).not.toHaveBeenCalled()
    expect(sdkMocks.fetchMyLeaves).toHaveBeenCalledWith(1n, VALID_ADDRESS)
    expect(console.log).toHaveBeenCalledWith("Read-only view; withdraw and refund need the pledge owner's wallet.")
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^app id\s+title\s+status\s+deadline\s+pledge\s+amount$/u))
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO$/u))
    expect(console.log).not.toHaveBeenCalledWith(expect.stringMatching(/\swithdraw$/u))
  })

  it('hides pledge actions in a read-only view with several pledges', async () => {
    sdkMocks.fetchMyLeaves.mockResolvedValue([leaf(0, 500_000n), leaf(3, 1_000_000n)])

    expect(await runPledges(commandContext({ command: 'pledges', address: VALID_ADDRESS }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+0\s+0\.5 ALGO$/u))
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+3\s+1 ALGO$/u))
    expect(console.log).not.toHaveBeenCalledWith('Use --all to act on every pledge.')
  })

  it('rejects an invalid address', async () => {
    await expect(runPledges(commandContext({ command: 'pledges', address: 'ADDRESS' }))).rejects.toThrow('Invalid address: ADDRESS')
  })

  it('reads the address from the stored wallet session', async () => {
    whoamiMock.mockResolvedValue({ address: 'WALLET_ADDRESS' })

    expect(await runPledges(commandContext({ command: 'pledges', signer: 'wallet' }))).toBe(0)

    expect(mnemonicAddressMock).not.toHaveBeenCalled()
    expect(sdkMocks.fetchMyLeaves).toHaveBeenCalledWith(1n, 'WALLET_ADDRESS')
  })

  it('requires a wallet session or an address', async () => {
    whoamiMock.mockResolvedValue(undefined)

    await expect(runPledges(commandContext({ command: 'pledges', signer: 'wallet' }))).rejects.toThrow(
      'No active wallet session. Run `kasakame login` first, or pass --address',
    )
  })

  it('keeps readable pledges when one campaign read fails and one is not found', async () => {
    setCliLogLevel('debug')
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n, 2n, 3n]))
    sdkMocks.fetchCampaignHeader.mockImplementation((id) => {
      if (id === 1n) return Promise.resolve(HEADER)
      if (id === 2n) return Promise.reject(new SdkError('lookup', 'not found', { code: 'campaign-not-found' }))
      return Promise.reject(new Error('indexer timeout'))
    })

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+withdraw$/u))
    expect(console.log).toHaveBeenCalledWith('Note: 1 campaign could not be read from the indexer; results may be incomplete.')
    expect(console.error).toHaveBeenCalledWith('[cli:debug] campaign.lookup.skipped {"appId":"2"}')
    expect(console.error).toHaveBeenCalledWith(
      '[cli:warn] campaign.read.failed {"appId":"3","error":{"name":"Error","message":"indexer timeout"}}',
    )
  })

  it('wraps indexer failures when every campaign header fails to read', async () => {
    sdkMocks.fetchCampaignHeader.mockRejectedValue(new Error('indexer down'))

    await expect(runPledges(commandContext({ command: 'pledges' }))).rejects.toThrow(
      'Could not read pledges from the indexer: indexer down',
    )
  })

  it('wraps indexer failures', async () => {
    sdkMocks.fetchCampaignIds.mockRejectedValue(new Error('indexer down'))

    await expect(runPledges(commandContext({ command: 'pledges' }))).rejects.toThrow(
      'Could not read pledges from the indexer: indexer down',
    )
  })

  it('does not open the write signer', async () => {
    const context = commandContext({ command: 'pledges' })

    expect(await runPledges(context)).toBe(0)
    expect(context.session).not.toHaveBeenCalled()
  })
})
