import type * as Sdk from '@kasakame/sdk'
import { SdkError } from '@kasakame/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Mnemonic from '../auth/mnemonic/index.js'
import { setCliLogLevel } from '../log.js'
import { runPledges } from './pledges.js'
import { HEADER, VALID_ADDRESS, VAULT_FAILED, VAULT_OPEN, WALLET, commandContext, leaf, vaultBox } from './test-fixtures.js'

const sdkMocks = vi.hoisted(() => ({
  fetchCampaignIds: vi.fn<(...args: unknown[]) => unknown>(),
  fetchCampaignHeader: vi.fn<(id: bigint) => Promise<Sdk.CampaignHeader>>(),
  fetchChainTimestamp: vi.fn<(...args: unknown[]) => unknown>(),
  campaignStatus: vi.fn<(header: Sdk.CampaignHeader) => Sdk.CampaignStatus>(),
  fetchMyLeaves: vi.fn<(...args: unknown[]) => unknown>(),
  fetchVaultBoxOrUndefined: vi.fn<(...args: unknown[]) => unknown>(),
  fetchVaultConfig: vi.fn<(...args: unknown[]) => unknown>(),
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

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n]))
  sdkMocks.fetchCampaignHeader.mockResolvedValue(HEADER)
  sdkMocks.fetchChainTimestamp.mockResolvedValue(2_000n)
  sdkMocks.campaignStatus.mockReturnValue('open')
  sdkMocks.fetchMyLeaves.mockResolvedValue([leaf(0, 1_500_000n)])
  sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValue(vaultBox(VAULT_OPEN))
  sdkMocks.fetchVaultConfig.mockResolvedValue({ window: 86_400n, registryAppId: 1n, sweepTarget: 'SWEEP' })
  mnemonicAddressMock.mockResolvedValue(WALLET.address)
})

afterEach(() => {
  setCliLogLevel(undefined)
  vi.unstubAllEnvs()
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

  it('marks a live cap-saturated failed pledge for settle-open', async () => {
    sdkMocks.campaignStatus.mockReturnValue('failed')
    sdkMocks.fetchCampaignHeader.mockResolvedValue({ ...HEADER, deadlineSeconds: 10_000n })

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^1\s+Title\s+failed\s+1970-01-01 02:46 UTC\s+0\s+1\.5 ALGO\s+settle-open$/u),
    )
    expect(sdkMocks.fetchVaultConfig).not.toHaveBeenCalled()
  })

  it('fetches the vault config once across failed campaigns', async () => {
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n, 2n]))
    sdkMocks.fetchCampaignHeader.mockImplementation((id) => Promise.resolve({ ...HEADER, id }))
    sdkMocks.campaignStatus.mockReturnValue('failed')
    sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValue(vaultBox(VAULT_FAILED))

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(sdkMocks.fetchVaultConfig).toHaveBeenCalledTimes(1)
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+failed\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+refund$/u))
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^2\s+Title\s+failed\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+refund$/u))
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

  it('marks a refund window that has expired', async () => {
    sdkMocks.campaignStatus.mockReturnValue('failed')
    sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValue(vaultBox(VAULT_FAILED, { settledAt: 1_000n }))
    sdkMocks.fetchVaultConfig.mockResolvedValue({ window: 500n, registryAppId: 1n, sweepTarget: 'SWEEP' })

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^1\s+Title\s+failed\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+window closed$/u),
    )
  })

  it('keeps a settled refund available inside its window', async () => {
    sdkMocks.campaignStatus.mockReturnValue('failed')
    sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValue(vaultBox(VAULT_FAILED, { settledAt: 1_000n }))
    sdkMocks.fetchVaultConfig.mockResolvedValue({ window: 10_000n, registryAppId: 1n, sweepTarget: 'SWEEP' })

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+failed\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+refund$/u))
  })

  it('marks a failed refund without a vault box', async () => {
    sdkMocks.campaignStatus.mockReturnValue('failed')
    sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValue(undefined)

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^1\s+Title\s+failed\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+no vault box$/u),
    )
  })

  it('keeps readable pledges when one vault read fails', async () => {
    setCliLogLevel('warn')
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n, 2n]))
    sdkMocks.fetchCampaignHeader.mockImplementation((id) => Promise.resolve({ ...HEADER, id, status: id === 2n ? 'failed' : 'open' }))
    sdkMocks.campaignStatus.mockImplementation((header) => (header.status === 'failed' ? 'failed' : 'open'))
    sdkMocks.fetchVaultBoxOrUndefined.mockRejectedValue(new Error('algod down'))

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+withdraw$/u))
    expect(console.log).toHaveBeenCalledWith('Note: 1 campaign could not be read; results may be incomplete.')
    expect(console.error).toHaveBeenCalledWith(
      '[cli:warn] campaign.read.failed {"appId":"2","error":{"name":"Error","message":"algod down"}}',
    )
  })

  it('keeps readable pledges when the vault config fails', async () => {
    setCliLogLevel('warn')
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n, 2n]))
    sdkMocks.fetchCampaignHeader.mockImplementation((id) => Promise.resolve({ ...HEADER, id, status: id === 2n ? 'failed' : 'open' }))
    sdkMocks.campaignStatus.mockImplementation((header) => (header.status === 'failed' ? 'failed' : 'open'))
    sdkMocks.fetchVaultBoxOrUndefined.mockImplementation((id) => Promise.resolve(id === 2n ? vaultBox(VAULT_FAILED) : vaultBox(VAULT_OPEN)))
    sdkMocks.fetchVaultConfig.mockRejectedValue(new Error('vault config down'))

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+withdraw$/u))
    expect(console.log).toHaveBeenCalledWith('Note: 1 campaign could not be read; results may be incomplete.')
    expect(console.error).toHaveBeenCalledWith(
      '[cli:warn] campaign.read.failed {"appId":"2","error":{"name":"Error","message":"vault config down"}}',
    )
  })

  it('reports no live pledges', async () => {
    sdkMocks.fetchMyLeaves.mockResolvedValue([])

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith('No live pledges by BACKER on testnet.')
  })

  it('shows a state-only view for an explicit address', async () => {
    expect(await runPledges(commandContext({ command: 'pledges', address: VALID_ADDRESS, signer: 'wallet' }))).toBe(0)

    expect(mnemonicAddressMock).not.toHaveBeenCalled()
    expect(whoamiMock).not.toHaveBeenCalled()
    expect(sdkMocks.fetchMyLeaves).toHaveBeenCalledWith(1n, VALID_ADDRESS)
    expect(console.log).toHaveBeenCalledWith("Read-only view; withdraw and refund need the pledge owner's wallet.")
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^app id\s+title\s+status\s+deadline\s+pledge\s+amount$/u))
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO$/u))
    expect(console.log).not.toHaveBeenCalledWith(expect.stringMatching(/\swithdraw$/u))
  })

  it('keeps actions when --address selects a mnemonic account', async () => {
    mnemonicAddressMock.mockResolvedValue(VALID_ADDRESS)

    expect(
      await runPledges(commandContext({ command: 'pledges', address: VALID_ADDRESS, signer: 'mnemonic', mnemonicFile: '/tmp/mnemonic' })),
    ).toBe(0)

    expect(mnemonicAddressMock).toHaveBeenCalledWith('/tmp/mnemonic', undefined, VALID_ADDRESS)
    expect(sdkMocks.fetchMyLeaves).toHaveBeenCalledWith(1n, VALID_ADDRESS)
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+withdraw$/u))
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('Read-only view'))
  })

  it('keeps --address read-only when no mnemonic is supplied', async () => {
    vi.stubEnv('KASAKAME_MNEMONIC', '')

    expect(await runPledges(commandContext({ command: 'pledges', address: VALID_ADDRESS, signer: 'mnemonic' }))).toBe(0)

    expect(mnemonicAddressMock).not.toHaveBeenCalled()
    expect(console.log).toHaveBeenCalledWith("Read-only view; withdraw and refund need the pledge owner's wallet.")
  })

  it('rejects a mnemonic that does not control --address', async () => {
    mnemonicAddressMock.mockRejectedValue(new Error(`The mnemonic does not control ${VALID_ADDRESS}`))

    await expect(
      runPledges(commandContext({ command: 'pledges', address: VALID_ADDRESS, signer: 'mnemonic', mnemonicFile: '/tmp/mnemonic' })),
    ).rejects.toThrow(`The mnemonic does not control ${VALID_ADDRESS}`)
  })

  it('hides pledge actions in a read-only view with several pledges', async () => {
    sdkMocks.fetchMyLeaves.mockResolvedValue([leaf(0, 500_000n), leaf(3, 1_000_000n)])

    expect(await runPledges(commandContext({ command: 'pledges', address: VALID_ADDRESS, signer: 'wallet' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+0\s+0\.5 ALGO$/u))
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+3\s+1 ALGO$/u))
    expect(console.log).not.toHaveBeenCalledWith('Use --all to act on every pledge.')
  })

  it('rejects an invalid address', async () => {
    await expect(runPledges(commandContext({ command: 'pledges', address: 'ADDRESS', signer: 'wallet' }))).rejects.toThrow(
      'Invalid address: ADDRESS',
    )
  })

  it('reads the address from the stored wallet session', async () => {
    whoamiMock.mockReturnValue({ address: 'WALLET_ADDRESS' })

    expect(await runPledges(commandContext({ command: 'pledges', signer: 'wallet' }))).toBe(0)

    expect(mnemonicAddressMock).not.toHaveBeenCalled()
    expect(sdkMocks.fetchMyLeaves).toHaveBeenCalledWith(1n, 'WALLET_ADDRESS')
  })

  it('requires a wallet session or an address', async () => {
    whoamiMock.mockReturnValue(undefined)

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
    expect(console.log).toHaveBeenCalledWith('Note: 1 campaign could not be read; results may be incomplete.')
    expect(console.error).toHaveBeenCalledWith('[cli:debug] campaign.lookup.skipped {"appId":"2"}')
    expect(console.error).toHaveBeenCalledWith(
      '[cli:warn] campaign.read.failed {"appId":"3","error":{"name":"Error","message":"indexer timeout"}}',
    )
  })

  it('keeps readable pledges when one pledge read fails', async () => {
    setCliLogLevel('warn')
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n, 2n]))
    sdkMocks.fetchCampaignHeader.mockImplementation((id) => Promise.resolve({ ...HEADER, id }))
    sdkMocks.fetchMyLeaves.mockImplementation((id) =>
      id === 1n ? Promise.resolve([leaf(0, 1_500_000n)]) : Promise.reject(new Error('replay failed')),
    )

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(0)

    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^1\s+Title\s+open\s+1970-01-01 00:16 UTC\s+0\s+1\.5 ALGO\s+withdraw$/u))
    expect(console.log).toHaveBeenCalledWith('Note: 1 campaign could not be read; results may be incomplete.')
    expect(console.error).toHaveBeenCalledWith(
      '[cli:warn] campaign.read.failed {"appId":"2","error":{"name":"Error","message":"replay failed"}}',
    )
  })

  it('exits non-zero when every pledge read fails', async () => {
    sdkMocks.fetchCampaignIds.mockResolvedValue(new Set([1n, 2n]))
    sdkMocks.fetchCampaignHeader.mockImplementation((id) => Promise.resolve({ ...HEADER, id }))
    sdkMocks.fetchMyLeaves.mockRejectedValue(new Error('indexer down'))

    expect(await runPledges(commandContext({ command: 'pledges' }))).toBe(1)

    expect(console.log).toHaveBeenCalledWith('Could not read live pledges by BACKER on testnet.')
    expect(console.log).toHaveBeenCalledWith('Note: 2 campaigns could not be read; results may be incomplete.')
  })

  it('wraps indexer failures when every campaign header fails to read', async () => {
    sdkMocks.fetchCampaignHeader.mockRejectedValue(new Error('indexer down'))

    await expect(runPledges(commandContext({ command: 'pledges' }))).rejects.toThrow(
      'Could not read pledges from the indexer: indexer down',
    )
  })

  it('preserves SDK errors without double-prefixing', async () => {
    const error = new SdkError('network', 'fetch failed', { code: 'unreachable', operation: 'fetchCampaignIds' })
    sdkMocks.fetchCampaignIds.mockRejectedValue(error)

    await expect(runPledges(commandContext({ command: 'pledges' }))).rejects.toBe(error)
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
