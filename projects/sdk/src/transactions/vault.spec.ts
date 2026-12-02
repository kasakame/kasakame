import { VAULT_BOX_STATUS_FAILED_HEX } from '@kasakame/constants'
import type { Mock } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SdkLogger } from '../runtime/log.js'
import { setSdkLogger } from '../runtime/log.js'
import { SdkError } from '../runtime/sdk-error.js'
import {
  VAULT_APP_ADDRESS,
  campaignBoxValueMock,
  refundWindowMock,
  resetMocks,
  sweepTargetMock,
  vaultRegistryMock,
} from './test-fixtures.js'
import { fetchVaultBox, fetchVaultConfig, refundWindowEndsAt, vaultAddress } from './vault.js'

vi.mock('../generated/ClaimsVaultClient.js', async () => (await import('./test-fixtures.js')).vaultClientModule)
vi.mock('../runtime/config.js', async () => (await import('./test-fixtures.js')).runtimeConfigModule)

beforeEach(resetMocks)

afterEach(() => {
  setSdkLogger(undefined)
})

function captureDebug(): Mock<SdkLogger['debug']> {
  const debug = vi.fn<SdkLogger['debug']>()
  setSdkLogger({
    debug,
    info: vi.fn<SdkLogger['info']>(),
    warn: vi.fn<SdkLogger['warn']>(),
    error: vi.fn<SdkLogger['error']>(),
  })
  return debug
}

describe('vault helpers', () => {
  it('vaultAddress derives from the configured vault app id', () => {
    expect(vaultAddress()).toBe(VAULT_APP_ADDRESS)
  })

  it('fetchVaultBox unpacks and logs the 65-byte box', async () => {
    const debug = captureDebug()
    const box = new Uint8Array(65)
    box[56] = 2
    campaignBoxValueMock.mockResolvedValue(box)

    await expect(fetchVaultBox(9n)).resolves.toMatchObject({ status: Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16) })
    const event = debug.mock.calls.find(([name]) => name === 'vault.box')?.[1]
    expect(event).toMatchObject({
      appId: '9',
      boxStatus: Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16),
      paidIn: '0',
      paidOut: '0',
      settledAt: '0',
    })
    expect(event?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('fetchVaultBox returns undefined and logs a missing box', async () => {
    const debug = captureDebug()

    campaignBoxValueMock.mockResolvedValue(undefined)
    await expect(fetchVaultBox(9n)).resolves.toBeUndefined()

    campaignBoxValueMock.mockRejectedValue(new Error('box not found'))
    await expect(fetchVaultBox(9n)).resolves.toBeUndefined()

    expect(debug).toHaveBeenCalledWith('vault.box.missing', { appId: '9' })
  })

  it('fetchVaultBox propagates a non-404 read error', async () => {
    campaignBoxValueMock.mockRejectedValue(new Error('socket hang up'))
    await expect(fetchVaultBox(9n)).rejects.toThrow('socket hang up')
  })

  it('fetchVaultBox rejects a malformed box with a typed failure', async () => {
    campaignBoxValueMock.mockResolvedValue(new Uint8Array(3))

    const failure = await fetchVaultBox(9n).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({
      type: 'chain-state',
      operation: 'fetchVaultBox',
      appId: 9n,
      message: 'vault box for campaign 9 has 3 bytes, expected 65',
    })
  })

  it('fetchVaultConfig reads and logs the Registry, window, and sweep target', async () => {
    const debug = captureDebug()
    refundWindowMock.mockResolvedValue(63_072_000n)
    sweepTargetMock.mockResolvedValue('SWEEP')
    vaultRegistryMock.mockResolvedValue(1_001n)

    await expect(fetchVaultConfig()).resolves.toStrictEqual({ registryAppId: 1_001n, window: 63_072_000n, sweepTarget: 'SWEEP' })
    expect(debug).toHaveBeenCalledWith('vault.config', {
      registryAppId: '1001',
      window: '63072000',
      sweepTarget: 'SWEEP',
    })
  })

  it('fetchVaultConfig throws a typed error when the Registry is missing', async () => {
    vaultRegistryMock.mockResolvedValue(undefined)
    const failure = await fetchVaultConfig().catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'chain-state', appId: 2002n, message: 'vault 2002 is missing registry' })
  })

  it('fetchVaultConfig throws a typed error when the refund window is missing', async () => {
    refundWindowMock.mockResolvedValue(undefined)
    const failure = await fetchVaultConfig().catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'chain-state', appId: 2002n, message: 'vault 2002 is missing refundWindow' })
  })

  it('fetchVaultConfig throws a typed error when the sweep target is missing', async () => {
    sweepTargetMock.mockResolvedValue(undefined)
    const failure = await fetchVaultConfig().catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'chain-state', appId: 2002n, message: 'vault 2002 is missing sweepTarget' })
  })

  it('refundWindowEndsAt is settlement plus the configured window', () => {
    expect(refundWindowEndsAt(1_000n, 5n)).toBe(1_005n)
  })
})
