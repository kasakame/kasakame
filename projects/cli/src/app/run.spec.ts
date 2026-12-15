import { SdkError } from '@kasakame/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandContext } from '../commands/context.js'
import { run } from './run.js'

const configureNetworkMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const openCliSessionMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const runRefundMock = vi.hoisted(() => vi.fn<(context: CommandContext) => Promise<number>>())
const runWithdrawMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const runClaimMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const runAbortMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const runDeleteMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const runPledgesMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const runCampaignsMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const runSettleOpenMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const runFinalizeMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const runReleaseClaimedMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const runLoginMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const runWhoamiMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const runLogoutMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())

vi.mock('./network.js', () => ({ configureNetwork: configureNetworkMock }))
vi.mock('../auth/open-session.js', () => ({ openCliSession: openCliSessionMock }))
vi.mock('../commands/index.js', () => ({
  runRefund: runRefundMock,
  runWithdraw: runWithdrawMock,
  runClaim: runClaimMock,
  runAbort: runAbortMock,
  runDelete: runDeleteMock,
  runPledges: runPledgesMock,
  runCampaigns: runCampaignsMock,
  runSettleOpen: runSettleOpenMock,
  runFinalize: runFinalizeMock,
  runReleaseClaimed: runReleaseClaimedMock,
  runLogin: runLoginMock,
  runWhoami: runWhoamiMock,
  runLogout: runLogoutMock,
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('run', () => {
  it('prints usage with no arguments', async () => {
    expect(await run([])).toBe(0)
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Usage: kasakame'))
  })

  it('prints usage with --help', async () => {
    expect(await run(['--help'])).toBe(0)
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Usage: kasakame'))
  })

  it('prints usage with -h', async () => {
    expect(await run(['-h'])).toBe(0)
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Usage: kasakame'))
  })

  it('lists the vault cleanup commands in the usage', async () => {
    expect(await run(['--help'])).toBe(0)
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('settle-open <appId>'))
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('finalize <appId>'))
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('release-claimed <appId>'))
  })

  it('dispatches login without configuring the chain', async () => {
    runLoginMock.mockResolvedValue(0)

    expect(await run(['login'])).toBe(0)
    expect(runLoginMock).toHaveBeenCalled()
    expect(configureNetworkMock).not.toHaveBeenCalled()
  })

  it('dispatches whoami without configuring the chain', async () => {
    runWhoamiMock.mockResolvedValue(0)

    expect(await run(['whoami'])).toBe(0)
    expect(runWhoamiMock.mock.calls[0]?.[0]).toMatchObject({ options: { command: 'whoami' } })
    expect(configureNetworkMock).not.toHaveBeenCalled()
  })

  it('dispatches logout without configuring the chain', async () => {
    runLogoutMock.mockResolvedValue(0)

    expect(await run(['logout'])).toBe(0)
    expect(runLogoutMock).toHaveBeenCalled()
    expect(configureNetworkMock).not.toHaveBeenCalled()
  })

  it('configures the chain and runs refund', async () => {
    runRefundMock.mockResolvedValue(0)

    expect(await run(['refund', '123'])).toBe(0)
    expect(configureNetworkMock).toHaveBeenCalledWith(
      expect.objectContaining({
        command: 'refund',
        appId: 123n,
        network: 'testnet',
        signer: 'wallet',
      }),
    )
    expect(runRefundMock.mock.calls[0]?.[0]).toMatchObject({ options: { appId: 123n } })
  })

  it('propagates the refund exit code', async () => {
    runRefundMock.mockResolvedValue(1)

    expect(await run(['refund', '123'])).toBe(1)
  })

  it('configures the chain and runs withdraw', async () => {
    runWithdrawMock.mockResolvedValue(0)

    expect(await run(['withdraw', '123'])).toBe(0)
    expect(configureNetworkMock).toHaveBeenCalledWith(expect.objectContaining({ command: 'withdraw', appId: 123n }))
    expect(runWithdrawMock.mock.calls[0]?.[0]).toMatchObject({ options: { appId: 123n } })
  })

  it('accepts localnet mnemonic dry-runs for claim', async () => {
    runClaimMock.mockResolvedValue(0)

    expect(await run(['claim', '5', '--network', 'localnet', '--vault', '7', '--signer', 'mnemonic', '--dry-run'])).toBe(0)
    expect(configureNetworkMock).toHaveBeenCalledWith(
      expect.objectContaining({
        command: 'claim',
        appId: 5n,
        network: 'localnet',
        signer: 'mnemonic',
        vaultAppId: 7n,
        dryRun: true,
      }),
    )
    expect(runClaimMock.mock.calls[0]?.[0]).toMatchObject({ options: { appId: 5n, dryRun: true } })
  })

  it('configures the chain and runs abort', async () => {
    runAbortMock.mockResolvedValue(0)

    expect(await run(['abort', '123'])).toBe(0)
    expect(configureNetworkMock).toHaveBeenCalledWith(expect.objectContaining({ command: 'abort', appId: 123n }))
    expect(runAbortMock.mock.calls[0]?.[0]).toMatchObject({ options: { appId: 123n } })
  })

  it('configures the chain and runs delete', async () => {
    runDeleteMock.mockResolvedValue(0)

    expect(await run(['delete', '123'])).toBe(0)
    expect(configureNetworkMock).toHaveBeenCalledWith(expect.objectContaining({ command: 'delete', appId: 123n }))
    expect(runDeleteMock.mock.calls[0]?.[0]).toMatchObject({ options: { appId: 123n } })
  })

  it.each([
    ['settle-open', runSettleOpenMock],
    ['finalize', runFinalizeMock],
    ['release-claimed', runReleaseClaimedMock],
  ] as const)('configures the chain and runs %s', async (command, runner) => {
    runner.mockResolvedValue(0)

    expect(await run([command, '123'])).toBe(0)
    expect(configureNetworkMock).toHaveBeenCalledWith(expect.objectContaining({ command, appId: 123n }))
    expect(runner.mock.calls[0]?.[0]).toMatchObject({ options: { appId: 123n } })
  })

  it('configures the chain and lists pledges', async () => {
    runPledgesMock.mockResolvedValue(0)

    expect(await run(['pledges'])).toBe(0)
    expect(configureNetworkMock).toHaveBeenCalledWith(expect.objectContaining({ command: 'pledges' }))
    expect(runPledgesMock).toHaveBeenCalled()
  })

  it('configures the chain and lists campaigns', async () => {
    runCampaignsMock.mockResolvedValue(0)

    expect(await run(['campaigns', '--address', 'ADDRESS'])).toBe(0)
    expect(configureNetworkMock).toHaveBeenCalledWith(expect.objectContaining({ command: 'campaigns' }))
    expect(runCampaignsMock.mock.calls[0]?.[0]).toMatchObject({ options: { address: 'ADDRESS' } })
  })

  it('reports invalid arguments', async () => {
    expect(await run(['refund'])).toBe(1)
    expect(console.error).toHaveBeenCalledWith('Error: refund requires exactly one app id')
    expect(configureNetworkMock).not.toHaveBeenCalled()
  })

  it('prints an Error message', async () => {
    runLoginMock.mockRejectedValue(new Error('relay down'))

    expect(await run(['login'])).toBe(1)
    expect(console.error).toHaveBeenCalledWith('Error: relay down')
  })

  it('prints a non-Error rejection', async () => {
    runLoginMock.mockRejectedValue('relay down')

    expect(await run(['login'])).toBe(1)
    expect(console.error).toHaveBeenCalledWith('Error: Could not connect the wallet. Please try again.')
  })

  it('maps SDK failures and hides the raw chain message by default', async () => {
    runClaimMock.mockRejectedValue(
      SdkError.fromCode('proof-does-not-match-root', 'transaction ABC: logic eval error: proof does not match root'),
    )

    expect(await run(['claim', '1'])).toBe(1)
    expect(console.error).toHaveBeenCalledWith('Error: Another pledge or refund landed first. Retry the command.')
    expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining('logic eval error'))
  })

  it('prints full SDK failure detail only at debug level', async () => {
    runClaimMock.mockRejectedValue(new SdkError('network', 'fetch failed', { operation: 'claim', appId: 1n }))

    expect(await run(['claim', '1', '--log-level', 'debug'])).toBe(1)
    expect(console.error).toHaveBeenCalledWith('Error: Could not reach the chain. Check your connection and try again.')
    expect(console.error).toHaveBeenCalledWith('[detail] type=network operation=claim appId=1')
    expect(console.error).toHaveBeenCalledWith('[detail] message: fetch failed')
    expect(console.error).toHaveBeenCalledWith('[detail] stack:')
  })

  it('does not open the signer for a command that never asks', async () => {
    runPledgesMock.mockResolvedValue(0)

    expect(await run(['pledges'])).toBe(0)
    expect(openCliSessionMock).not.toHaveBeenCalled()
  })

  it('closes the signer after a successful command', async () => {
    const close = vi.fn<(...args: unknown[]) => unknown>(() => Promise.resolve())
    openCliSessionMock.mockResolvedValue({ wallet: { address: 'ADDRESS', signer: vi.fn<(...args: unknown[]) => unknown>() }, close })
    runRefundMock.mockImplementation(async (context: CommandContext) => {
      await context.session()
      return 0
    })

    expect(await run(['refund', '123'])).toBe(0)
    expect(openCliSessionMock).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
  })

  it('closes the signer after a failed command', async () => {
    const close = vi.fn<(...args: unknown[]) => unknown>(() => Promise.resolve())
    openCliSessionMock.mockResolvedValue({ wallet: { address: 'ADDRESS', signer: vi.fn<(...args: unknown[]) => unknown>() }, close })
    runRefundMock.mockImplementation(async (context: CommandContext) => {
      await context.session()
      throw new Error('rejected')
    })

    expect(await run(['refund', '123'])).toBe(1)
    expect(close).toHaveBeenCalledOnce()
  })

  it('logs command start, close failure, and preserved exit code at debug without leaking secrets', async () => {
    const close = vi.fn<(...args: unknown[]) => unknown>(() => Promise.reject(new Error('relay closed')))
    openCliSessionMock.mockResolvedValue({ wallet: { address: 'ADDRESS', signer: vi.fn<(...args: unknown[]) => unknown>() }, close })
    runRefundMock.mockImplementation(async (context: CommandContext) => {
      await context.session()
      return 0
    })

    expect(await run(['refund', '123', '--signer', 'mnemonic', '--mnemonic-file', '/secret/phrase.txt', '--log-level', 'debug'])).toBe(0)

    expect(console.error).toHaveBeenCalledWith(
      '[cli:debug] cli.start {"command":"refund","network":"testnet","appId":"123","dryRun":false}',
    )
    expect(console.error).toHaveBeenCalledWith('[cli:debug] session.close.failed {"error":{"name":"Error","message":"relay closed"}}')
    expect(console.error).toHaveBeenCalledWith('[cli:debug] cli.exit {"command":"refund","exitCode":0}')
    const output = vi.mocked(console.error).mock.calls.flat().join('\n')
    expect(output).not.toContain('mnemonic')
    expect(output).not.toContain('phrase.txt')
    expect(output).not.toContain('signer')
  })

  it('logs command exit code 1 when a command fails at debug', async () => {
    runLoginMock.mockRejectedValue(new Error('relay down'))

    expect(await run(['login', '--verbose'])).toBe(1)

    expect(console.error).toHaveBeenCalledWith('[cli:debug] cli.start {"command":"login","network":"testnet","dryRun":false}')
    expect(console.error).toHaveBeenCalledWith('[cli:debug] cli.exit {"command":"login","exitCode":1}')
  })
})
