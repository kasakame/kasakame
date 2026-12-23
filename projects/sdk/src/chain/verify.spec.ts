import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { SdkError } from '../errors.js'
import { SPECS_VERSION } from '../index.js'
import { setSdkLogger } from '../runtime/log.js'
import { configureTestSdk, resetTestSdk } from '../test/sdk.js'
import * as fixtures from '../transactions/test-fixtures.js'
import { campaignProgramHash, verifyDeployment } from './verify.js'

beforeEach(() => {
  fixtures.resetMocks()
  configureTestSdk()
  setSdkLogger(fixtures.loggerMock)
})

describe('campaignProgramHash', () => {
  it('binds the approval length and both programs', () => {
    const approval = new Uint8Array([1, 2, 3])
    const clear = new Uint8Array([4, 5])
    const expected = createHash('sha256').update(Buffer.from('0000000000000003', 'hex')).update(approval).update(clear).digest('hex')
    const hash = campaignProgramHash(approval, clear)
    expect(hash).toHaveLength(32)
    expect(Buffer.from(hash).toString('hex')).toBe(expected)
    expect(campaignProgramHash(new Uint8Array([1, 2]), new Uint8Array([3]))).not.toStrictEqual(
      campaignProgramHash(new Uint8Array([1]), new Uint8Array([2, 3])),
    )
  })
})

describe('verifyDeployment', () => {
  it('verifyDeployment accepts a Registry with the matching Campaign hash', async () => {
    await expect(verifyDeployment()).resolves.toBeUndefined()
    const verified = fixtures.loggerMock.debug.mock.calls.find(([event]) => event === 'deployment.verified')?.[1]
    expect(verified).toMatchObject({ registryAppId: '1001', specsVersion: SPECS_VERSION })
    assert(verified !== undefined)
    assert(typeof verified.programHash === 'string')
    expect(verified.programHash).toMatch(/^[0-9a-f]{64}$/u)
  })

  it('verifyDeployment rejects a Registry with another Campaign hash', async () => {
    fixtures.campaignProgramHashMock.mockReturnValue(new Uint8Array(32).fill(7))

    const failure = await verifyDeployment().catch((caught: unknown) => caught)
    expect(failure).toBeInstanceOf(SdkError)
    assert(failure instanceof Error)
    expect(failure.message).toContain(
      `the Registry expects Campaign program hash ${'07'.repeat(32)}, but this SDK ships contracts ${SPECS_VERSION}`,
    )
    expect(fixtures.loggerMock.error).toHaveBeenCalledWith(
      'deployment.failed',
      expect.objectContaining({
        appId: '1001',
        error: { type: 'registry', code: 'hash-mismatch', message: failure.message, name: 'SdkError' },
      }),
    )
  })

  it('verifyDeployment rejects a Registry bound to another vault', async () => {
    fixtures.registryVaultMock.mockResolvedValue(9_999n)

    const failure = await verifyDeployment().catch((caught: unknown) => caught)
    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({
      type: 'registry',
      code: 'vault-mismatch',
      appId: 1_001n,
      message: 'the Registry binds vault 9999, but this SDK is configured for vault 2002',
    })
  })

  it('verifyDeployment allows a Registry that is not bound to a vault', async () => {
    fixtures.registryVaultMock.mockResolvedValue(0n)

    await expect(verifyDeployment()).resolves.toBeUndefined()
  })

  it('verifyDeployment allows a missing Registry vault', async () => {
    fixtures.registryVaultMock.mockResolvedValue(undefined)

    await expect(verifyDeployment()).resolves.toBeUndefined()
  })

  it('verifyDeployment treats a missing Registry hash as a mismatch', async () => {
    fixtures.campaignProgramHashMock.mockReturnValue(undefined)

    await expect(verifyDeployment()).rejects.toThrow(/Campaign program hash missing/u)
  })

  it('verifyDeployment wraps Registry read failures', async () => {
    fixtures.campaignProgramHashMock.mockRejectedValueOnce(new Error('registry unreachable'))

    await expect(verifyDeployment()).rejects.toThrow('could not read the Registry global state: registry unreachable')
  })

  it('verifyDeployment classifies a read failure that carries a contract assert', async () => {
    fixtures.campaignProgramHashMock.mockRejectedValueOnce(new Error('campaign is not open'))

    const error = await verifyDeployment().catch((caught: unknown) => caught)
    expect(error).toMatchObject({ type: 'contract', code: 'campaign-is-not-open' })
    assert(error instanceof Error)
    expect(error.message).toContain('could not read the Registry global state:')
  })

  it('verifyDeployment stringifies a non-Error Registry failure', async () => {
    fixtures.campaignProgramHashMock.mockRejectedValueOnce('offline')

    await expect(verifyDeployment()).rejects.toThrow('could not read the Registry global state: offline')
  })

  it('verifyDeployment rejects a registry-only config without a vault', async () => {
    configureTestSdk({ vaultAppId: 0n })

    const failure = await verifyDeployment().catch((caught: unknown) => caught)
    expect(failure).toMatchObject({ type: 'registry', code: 'vault-mismatch', message: 'this SDK is configured without a vault' })
  })

  it('verifyDeployment rejects a spec without bytecode', async () => {
    delete fixtures.appSpecMock.byteCode

    const failure = await verifyDeployment().catch((caught: unknown) => caught)
    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({
      type: 'validation',
      code: 'missing-bytecode',
      operation: 'verifyDeployment',
      appId: 1_001n,
    })
  })

  it('verifyDeployment rejects asynchronously with SdkError when unconfigured', async () => {
    resetTestSdk()
    setSdkLogger(fixtures.loggerMock)

    const promise = verifyDeployment()
    await expect(promise).rejects.toMatchObject({
      type: 'validation',
      code: 'sdk-not-configured',
      operation: 'verifyDeployment',
    })
    const logged = fixtures.loggerMock.warn.mock.calls.find(([event]) => event === 'deployment.failed')?.[1]
    expect(logged).toMatchObject({ error: { type: 'validation', code: 'sdk-not-configured', name: 'SdkError' } })
  })

  it('verifyDeployment no-ops without a Registry', async () => {
    fixtures.configureNoRegistry()

    await expect(verifyDeployment()).resolves.toBeUndefined()
    expect(fixtures.campaignProgramHashMock).not.toHaveBeenCalled()
    expect(fixtures.loggerMock.debug).toHaveBeenCalledWith('deployment.skipped', { reason: 'no-registry' })
  })
})
