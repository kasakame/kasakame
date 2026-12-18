import { VAULT_BOX_PREFIX } from '@kasakame/constants'
import { beforeEach, describe, expect, it } from 'vitest'
import { SdkError } from '../errors.js'
import { setSdkLogger } from '../runtime/log.js'
import { loggerMock } from '../test/logger.js'
import { configureTestSdk, resetTestSdk } from '../test/sdk.js'
import {
  VAULT_APP_ADDRESS,
  campaignBoxValueMock,
  refundWindowMock,
  resetMocks,
  sweepTargetMock,
  vaultGetAllMock,
  vaultRegistryMock,
} from '../transactions/test-fixtures.js'
import {
  VAULT_BOX_STATUS,
  fetchVaultBox,
  fetchVaultBoxOrUndefined,
  fetchVaultConfig,
  refundWindowEndsAt,
  vaultAddress,
  vaultBoxRef,
} from './vault.js'

beforeEach(() => {
  resetMocks()
  configureTestSdk()
})

function captureDebug() {
  setSdkLogger(loggerMock)
  return loggerMock.debug
}

describe('vault helpers', () => {
  it('vaultAddress derives from the configured vault app id', () => {
    expect(vaultAddress()).toBe(VAULT_APP_ADDRESS)
  })

  it('vaultBoxRef encodes the app id big-endian after the prefix', () => {
    expect(vaultBoxRef(0x0102030405060708n)).toStrictEqual([
      {
        appId: 2002n,
        name: new Uint8Array([VAULT_BOX_PREFIX.charCodeAt(0), 1, 2, 3, 4, 5, 6, 7, 8]),
      },
    ])
  })

  it('exposes the numeric vault box status bytes', () => {
    expect(VAULT_BOX_STATUS).toStrictEqual({ open: 1, failed: 2, claimed: 3 })
  })

  it('fetchVaultBox unpacks and logs the 65-byte box', async () => {
    const debug = captureDebug()
    const box = new Uint8Array(65)
    box[56] = VAULT_BOX_STATUS.failed
    campaignBoxValueMock.mockResolvedValue(box)

    await expect(fetchVaultBox(9n)).resolves.toMatchObject({ status: VAULT_BOX_STATUS.failed })
    const event = debug.mock.calls.find(([name]) => name === 'vault.box')?.[1]
    expect(event).toMatchObject({
      appId: '9',
      boxStatus: VAULT_BOX_STATUS.failed,
      paidIn: '0',
      paidOut: '0',
      settledAt: '0',
    })
    expect(event?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('fetchVaultBox throws a typed lookup and logs a missing box', async () => {
    const debug = captureDebug()

    campaignBoxValueMock.mockResolvedValue(undefined)
    await expect(fetchVaultBox(9n)).rejects.toMatchObject({
      type: 'lookup',
      code: 'vault-box-missing',
      operation: 'fetchVaultBox',
      appId: 9n,
    })

    campaignBoxValueMock.mockRejectedValue(new Error('box not found'))
    await expect(fetchVaultBox(9n)).rejects.toMatchObject({ type: 'lookup', code: 'vault-box-missing' })

    expect(debug).toHaveBeenCalledWith('vault.box.missing', { appId: '9' })
  })

  it('fetchVaultBox propagates a non-404 read error', async () => {
    campaignBoxValueMock.mockRejectedValue(new Error('socket hang up'))
    await expect(fetchVaultBox(9n)).rejects.toThrow('socket hang up')
  })

  it('fetchVaultBoxOrUndefined returns undefined for a missing box and rethrows other failures', async () => {
    campaignBoxValueMock.mockResolvedValue(undefined)
    await expect(fetchVaultBoxOrUndefined(9n)).resolves.toBeUndefined()

    campaignBoxValueMock.mockRejectedValue(new Error('socket hang up'))
    await expect(fetchVaultBoxOrUndefined(9n)).rejects.toThrow('socket hang up')
  })

  it('fetchVaultBox rejects a malformed box with a typed failure', async () => {
    campaignBoxValueMock.mockResolvedValue(new Uint8Array(3))

    const failure = await fetchVaultBox(9n).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({
      type: 'state',
      code: 'invalid-box',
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
    expect(vaultGetAllMock).toHaveBeenCalledOnce()
    expect(debug).toHaveBeenCalledWith(
      'vault.config',
      expect.objectContaining({
        registryAppId: '1001',
        window: '63072000',
        sweepTarget: 'SWEEP',
      }),
    )
  })

  it('fetchVaultConfig throws a typed error when the Registry is missing', async () => {
    vaultRegistryMock.mockResolvedValue(undefined)
    const failure = await fetchVaultConfig().catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'state', code: 'missing-registry', appId: 2002n, message: 'vault 2002 is missing registry' })
  })

  it('fetchVaultConfig throws a typed error when the refund window is missing', async () => {
    refundWindowMock.mockResolvedValue(undefined)
    const failure = await fetchVaultConfig().catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({
      type: 'state',
      code: 'missing-refund-window',
      appId: 2002n,
      message: 'vault 2002 is missing refundWindow',
    })
  })

  it('fetchVaultConfig throws a typed error when the sweep target is missing', async () => {
    sweepTargetMock.mockResolvedValue(undefined)
    const failure = await fetchVaultConfig().catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({
      type: 'state',
      code: 'missing-sweep-target',
      appId: 2002n,
      message: 'vault 2002 is missing sweepTarget',
    })
  })

  it('fetchVaultConfig classifies algod read failures with the vault app id', async () => {
    setSdkLogger(loggerMock)
    vaultGetAllMock.mockRejectedValueOnce(new Error('fetch failed'))

    await expect(fetchVaultConfig()).rejects.toMatchObject({
      type: 'network',
      code: 'unreachable',
      operation: 'fetchVaultConfig',
      appId: 2002n,
    })
    expect(loggerMock.error).toHaveBeenCalledWith('vault.config.failed', expect.objectContaining({ appId: '2002' }))
  })

  it('fetchVaultConfig rejects asynchronously with SdkError when unconfigured', async () => {
    resetTestSdk()
    setSdkLogger(loggerMock)

    const promise = fetchVaultConfig()
    await expect(promise).rejects.toMatchObject({
      type: 'validation',
      code: 'sdk-not-configured',
      operation: 'fetchVaultConfig',
    })
    const logged = loggerMock.warn.mock.calls.find(([event]) => event === 'vault.config.failed')?.[1]
    expect(logged).toMatchObject({ error: { type: 'validation', code: 'sdk-not-configured', name: 'SdkError' } })
  })

  it('refundWindowEndsAt is settlement plus the configured window', () => {
    expect(refundWindowEndsAt(1_000n, 5n)).toBe(1_005n)
  })
})
