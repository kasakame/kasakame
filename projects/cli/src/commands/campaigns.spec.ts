import type * as Sdk from '@kasakame/sdk'
import { SdkError } from '@kasakame/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runCampaigns } from './campaigns.js'
import { HEADER, VALID_ADDRESS, WALLET, commandContext } from './test-fixtures.js'

const sdkMocks = vi.hoisted(() => ({
  fetchCampaignIds: vi.fn<(...args: unknown[]) => unknown>(),
  fetchCampaignHeader: vi.fn<(id: bigint) => Promise<Sdk.CampaignHeader>>(),
  fetchChainTimestamp: vi.fn<(...args: unknown[]) => unknown>(),
  campaignStatus: vi.fn<(entry: { id: bigint }) => string | undefined>(),
}))
const whoamiMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const mnemonicAddressMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())

vi.mock('@kasakame/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof Sdk>()
  return {
    ...sdkMocks,
    SdkError: actual.SdkError,
    classifyChainError: actual.classifyChainError,
  }
})
vi.mock('../auth/wallet/index.js', () => ({ whoami: whoamiMock }))
vi.mock('../auth/mnemonic/index.js', () => ({ mnemonicAddress: mnemonicAddressMock }))

function header(overrides: Record<string, unknown>) {
  return { ...HEADER, ...overrides }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n]))
  sdkMocks.fetchCampaignHeader.mockResolvedValue(HEADER)
  sdkMocks.fetchChainTimestamp.mockResolvedValue(2_000n)
  sdkMocks.campaignStatus.mockReturnValue('open')
  mnemonicAddressMock.mockResolvedValue(WALLET.address)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('runCampaigns', () => {
  it('lists the action available for each creator campaign', async () => {
    const headers = new Map<bigint, Sdk.CampaignHeader>([
      [1n, header({ id: 1n, title: 'Claimed', creator: 'BACKER', status: 'claimed', raisedMicroAlgos: 10_000_000n })],
      [2n, header({ id: 2n, title: 'Funded', creator: 'BACKER', raisedMicroAlgos: 10_000_000n })],
      [3n, header({ id: 3n, title: 'Failed', creator: 'BACKER', goalMicroAlgos: 5_000_000n, raisedMicroAlgos: 2_000_000n })],
      [4n, header({ id: 4n, title: 'Empty', creator: 'BACKER', raisedMicroAlgos: 0n })],
      [5n, header({ id: 5n, title: 'Live', creator: 'BACKER', raisedMicroAlgos: 2_000_000n })],
      [6n, header({ id: 6n, title: 'Gone', creator: 'BACKER', deleted: true })],
      [7n, header({ id: 7n, title: 'Other', creator: 'OTHER' })],
    ])
    const statuses = new Map<bigint, string>([
      [1n, 'successful'],
      [2n, 'successful'],
      [3n, 'failed'],
      [4n, 'open'],
      [5n, 'open'],
      [6n, 'failed'],
      [7n, 'open'],
    ])
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n, 2n, 3n, 4n, 5n, 6n, 7n]))
    sdkMocks.fetchCampaignHeader.mockImplementation((id) => {
      const entry = headers.get(id)
      if (entry === undefined) return Promise.reject(new SdkError('not-found', 'not found', { code: 'campaign-not-found' }))
      return Promise.resolve(entry)
    })
    sdkMocks.campaignStatus.mockImplementation((entry: { id: bigint }) => statuses.get(entry.id))

    expect(await runCampaigns(commandContext({ command: 'campaigns' }))).toBe(0)

    expect(console.error).toHaveBeenCalledWith('Searching testnet for campaigns created by BACKER…')
    expect(console.log).toHaveBeenCalledWith('Campaigns created by BACKER on testnet:')
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^app id\s+title\s+status\s+raised \/ goal\s+deadline\s+action$/u))
    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^1\s+Claimed\s+successful \(claimed\)\s+10 \/ 10 ALGO\s+1970-01-01 00:16 UTC\s+delete$/u),
    )
    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^2\s+Funded\s+successful\s+10 \/ 10 ALGO\s+1970-01-01 00:16 UTC\s+claim$/u),
    )
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^3\s+Failed\s+failed\s+2 \/ 5 ALGO\s+1970-01-01 00:16 UTC\s+delete$/u))
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^4\s+Empty\s+open\s+0 \/ 10 ALGO\s+1970-01-01 00:16 UTC\s+delete$/u))
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^5\s+Live\s+open\s+2 \/ 10 ALGO\s+1970-01-01 00:16 UTC\s+-$/u))
    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^6\s+Gone\s+failed, deleted\s+2 \/ 10 ALGO\s+1970-01-01 00:16 UTC\s+-$/u),
    )
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('Other'))
  })

  it('reports no campaigns for the address', async () => {
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set())

    expect(await runCampaigns(commandContext({ command: 'campaigns' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith('No campaigns created by BACKER on testnet.')
  })

  it('hides creator actions in a read-only view', async () => {
    sdkMocks.fetchCampaignHeader.mockResolvedValue(header({ creator: VALID_ADDRESS, raisedMicroAlgos: 0n }))

    expect(await runCampaigns(commandContext({ command: 'campaigns', address: VALID_ADDRESS }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith("Read-only view; claim and delete need the creator's wallet.")
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^app id\s+title\s+status\s+raised \/ goal\s+deadline$/u))
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+0 \/ 10 ALGO\s+1970-01-01 00:16 UTC$/u))
    expect(console.log).not.toHaveBeenCalledWith(expect.stringMatching(/\sdelete$/u))
  })

  it('skips ids the indexer does not know', async () => {
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n, 2n, 3n]))
    sdkMocks.fetchCampaignHeader.mockImplementation((id) => {
      if (id === 1n) return Promise.resolve(header({ creator: 'BACKER', raisedMicroAlgos: 0n }))
      return Promise.reject(new SdkError('not-found', `campaign ${id.toString()} not found`, { code: 'campaign-not-found' }))
    })

    expect(await runCampaigns(commandContext({ command: 'campaigns' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith('Campaigns created by BACKER on testnet:')
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+0 \/ 10 ALGO\s+1970-01-01 00:16 UTC\s+delete$/u))
  })

  it('wraps indexer failures', async () => {
    sdkMocks.fetchCampaignHeader.mockRejectedValue(new Error('indexer down'))

    await expect(runCampaigns(commandContext({ command: 'campaigns' }))).rejects.toThrow(
      'Could not read campaigns from the indexer: indexer down',
    )
  })

  it('does not open the write signer', async () => {
    const context = commandContext({ command: 'campaigns' })

    expect(await runCampaigns(context)).toBe(0)
    expect(context.session).not.toHaveBeenCalled()
  })
})
