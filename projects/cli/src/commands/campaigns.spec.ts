import { MAX_UINT64 } from '@kasakame/constants'
import type * as Sdk from '@kasakame/sdk'
import { SdkError } from '@kasakame/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Mnemonic from '../auth/mnemonic/index.js'
import { setCliLogLevel } from '../log.js'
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
  return { ...actual, ...sdkMocks }
})
vi.mock('../auth/wallet/index.js', () => ({ whoami: whoamiMock }))
vi.mock('../auth/mnemonic/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof Mnemonic>()
  return { ...actual, mnemonicAddress: mnemonicAddressMock }
})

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
  setCliLogLevel(undefined)
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('runCampaigns', () => {
  it('lists the action available for each creator campaign', async () => {
    const headers = new Map<bigint, Sdk.CampaignHeader>([
      [1n, header({ id: 1n, title: 'Claimed', creator: 'BACKER', status: 'claimed', raisedMicroAlgos: 10_000_000n })],
      [2n, header({ id: 2n, title: 'Funded', creator: 'BACKER', raisedMicroAlgos: 10_000_000n })],
      [3n, header({ id: 3n, title: 'Failed', creator: 'BACKER', goalMicroAlgos: 5_000_000n, raisedMicroAlgos: 2_000_000n })],
      [4n, header({ id: 4n, title: 'Empty', creator: 'BACKER', raisedMicroAlgos: 0n })],
      [5n, header({ id: 5n, title: 'Live', creator: 'BACKER', raisedMicroAlgos: 2_000_000n, hardCapMicroAlgos: 15_000_000n })],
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
      if (entry === undefined) return Promise.reject(new SdkError('lookup', 'not found', { code: 'campaign-not-found' }))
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
    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^5\s+Live\s+open\s+2 \/ 10 ALGO \(cap 15\)\s+1970-01-01 00:16 UTC\s+abort$/u),
    )
    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^6\s+Gone\s+failed, deleted\s+2 \/ 10 ALGO\s+1970-01-01 00:16 UTC\s+-$/u),
    )
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('Other'))
  })

  it('sorts large app ids in ascending order', async () => {
    const lower = MAX_UINT64 - 1n
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([MAX_UINT64, lower]))
    sdkMocks.fetchCampaignHeader.mockImplementation((id) => Promise.resolve(header({ id, creator: 'BACKER', raisedMicroAlgos: 0n })))

    expect(await runCampaigns(commandContext({ command: 'campaigns' }))).toBe(0)

    const rows = vi
      .mocked(console.log)
      .mock.calls.map((call: unknown[]) => call[0])
      .filter((line): line is string => typeof line === 'string' && /^\d+\s+Title/u.test(line))
    expect(rows).toHaveLength(2)
    expect(rows[0]).toContain(lower.toString())
    expect(rows[1]).toContain(MAX_UINT64.toString())
  })

  it('labels scheduled campaigns with their UTC start time before startsAt', async () => {
    sdkMocks.fetchChainTimestamp.mockResolvedValue(1_000n)
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([8n]))
    sdkMocks.fetchCampaignHeader.mockResolvedValue(
      header({ id: 8n, title: 'Upcoming', creator: 'BACKER', raisedMicroAlgos: 0n, startsAtSeconds: 3_600n, deadlineSeconds: 90_000n }),
    )
    sdkMocks.campaignStatus.mockReturnValue('open')

    expect(await runCampaigns(commandContext({ command: 'campaigns' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^8\s+Upcoming\s+scheduled \(1970-01-01 01:00 UTC\)\s+0 \/ 10 ALGO\s+1970-01-02 01:00 UTC\s+delete$/u),
    )
  })

  it('reports no campaigns for the address', async () => {
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set())

    expect(await runCampaigns(commandContext({ command: 'campaigns' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith('No campaigns created by BACKER on testnet.')
  })

  it('hides creator actions in a read-only view', async () => {
    sdkMocks.fetchCampaignHeader.mockResolvedValue(header({ creator: VALID_ADDRESS, raisedMicroAlgos: 0n }))

    expect(await runCampaigns(commandContext({ command: 'campaigns', address: VALID_ADDRESS, signer: 'wallet' }))).toBe(0)

    expect(mnemonicAddressMock).not.toHaveBeenCalled()
    expect(console.log).toHaveBeenCalledWith("Read-only view; claim, abort, and delete need the creator's wallet.")
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^app id\s+title\s+status\s+raised \/ goal\s+deadline$/u))
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+0 \/ 10 ALGO\s+1970-01-01 00:16 UTC$/u))
    expect(console.log).not.toHaveBeenCalledWith(expect.stringMatching(/\sdelete$/u))
  })

  it('keeps actions when --address selects a mnemonic account', async () => {
    vi.stubEnv('KASAKAME_MNEMONIC', 'test phrase')
    mnemonicAddressMock.mockResolvedValue(VALID_ADDRESS)
    sdkMocks.fetchCampaignHeader.mockResolvedValue(header({ creator: VALID_ADDRESS, raisedMicroAlgos: 0n }))

    expect(await runCampaigns(commandContext({ command: 'campaigns', address: VALID_ADDRESS, signer: 'mnemonic' }))).toBe(0)

    expect(mnemonicAddressMock).toHaveBeenCalledWith(undefined, undefined, VALID_ADDRESS)
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+0 \/ 10 ALGO\s+1970-01-01 00:16 UTC\s+delete$/u))
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('Read-only view'))
  })

  it('skips ids the indexer does not know and logs at debug', async () => {
    setCliLogLevel('debug')
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n, 2n, 3n]))
    sdkMocks.fetchCampaignHeader.mockImplementation((id) => {
      if (id === 1n) return Promise.resolve(header({ creator: 'BACKER', raisedMicroAlgos: 0n }))
      return Promise.reject(new SdkError('lookup', `campaign ${id.toString()} not found`, { code: 'campaign-not-found' }))
    })

    expect(await runCampaigns(commandContext({ command: 'campaigns' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith('Campaigns created by BACKER on testnet:')
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+0 \/ 10 ALGO\s+1970-01-01 00:16 UTC\s+delete$/u))
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('Note:'))
    expect(console.error).toHaveBeenCalledWith('[cli:debug] campaign.lookup.skipped {"appId":"2"}')
    expect(console.error).toHaveBeenCalledWith('[cli:debug] campaign.lookup.skipped {"appId":"3"}')
  })

  it('keeps readable campaigns when one read fails and prints a short note', async () => {
    setCliLogLevel('warn')
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n, 2n]))
    sdkMocks.fetchCampaignHeader.mockImplementation((id) => {
      if (id === 1n) return Promise.resolve(header({ creator: 'BACKER', raisedMicroAlgos: 0n }))
      return Promise.reject(new Error('logic eval error: pc=42'))
    })

    expect(await runCampaigns(commandContext({ command: 'campaigns' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith('Campaigns created by BACKER on testnet:')
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+0 \/ 10 ALGO\s+1970-01-01 00:16 UTC\s+delete$/u))
    expect(console.log).toHaveBeenCalledWith('Note: 1 campaign could not be read; results may be incomplete.')
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('logic eval error'))
    expect(console.error).toHaveBeenCalledWith(
      '[cli:warn] campaign.read.failed {"appId":"2","error":{"name":"Error","message":"logic eval error: pc=42"}}',
    )
  })

  it('pluralizes the skipped note when several campaign reads fail', async () => {
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n, 2n, 3n]))
    sdkMocks.fetchCampaignHeader.mockImplementation((id) => {
      if (id === 1n) return Promise.resolve(header({ creator: 'BACKER', raisedMicroAlgos: 0n }))
      return Promise.reject(new Error('indexer 503'))
    })

    expect(await runCampaigns(commandContext({ command: 'campaigns' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith('Note: 2 campaigns could not be read; results may be incomplete.')
  })

  it('wraps indexer failures when every discovered campaign fails to read', async () => {
    sdkMocks.fetchCampaignHeader.mockRejectedValue(new Error('indexer down'))

    await expect(runCampaigns(commandContext({ command: 'campaigns' }))).rejects.toThrow(
      'Could not read campaigns from the indexer: indexer down',
    )
  })

  it('normalizes non-Error read failures when every campaign fails', async () => {
    sdkMocks.fetchCampaignHeader.mockRejectedValue('gateway timeout')

    await expect(runCampaigns(commandContext({ command: 'campaigns' }))).rejects.toThrow(
      'Could not read campaigns from the indexer: gateway timeout',
    )
  })

  it('preserves SDK errors without double-prefixing', async () => {
    const error = new SdkError('network', 'fetch failed', { code: 'unreachable', operation: 'fetchCampaignIds' })
    sdkMocks.fetchCampaignHeader.mockRejectedValue(error)

    await expect(runCampaigns(commandContext({ command: 'campaigns' }))).rejects.toBe(error)
  })

  it('does not open the write signer', async () => {
    const context = commandContext({ command: 'campaigns' })

    expect(await runCampaigns(context)).toBe(0)
    expect(context.session).not.toHaveBeenCalled()
  })
})
