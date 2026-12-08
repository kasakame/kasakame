import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SdkError } from '../errors.js'
import { OPERATIONS } from '../operations.js'
import { setSdkLogger } from '../runtime/log.js'
import { loggerMock } from '../test/logger.js'
import { fail } from './failure-log.js'

beforeEach(() => {
  setSdkLogger(loggerMock)
})

describe('fail', () => {
  it('logs a bare failure without optional context', () => {
    const error = new SdkError('unknown', 'boom')

    expect(() => fail(OPERATIONS.pledge, error)).toThrow(error)
    expect(loggerMock.error).toHaveBeenCalledWith('pledge.failed', {
      error: { type: 'unknown', message: 'boom', name: 'SdkError' },
    })
  })

  it('uses the read failure event for a read operation', () => {
    const error = new SdkError('lookup', 'missing')

    expect(() => fail(OPERATIONS.fetchCampaign, error)).toThrow(error)
    expect(loggerMock.warn).toHaveBeenCalledWith('campaign.read.failed', {
      error: { type: 'lookup', message: 'missing', name: 'SdkError' },
    })
  })

  it('logs wallet and session failures at warn', () => {
    for (const type of ['wallet', 'session'] as const) {
      vi.clearAllMocks()
      const error = new SdkError(type, type)
      expect(() => fail(OPERATIONS.pledge, error)).toThrow(error)
      expect(loggerMock.warn).toHaveBeenCalledWith('pledge.failed', {
        error: { type, message: type, name: 'SdkError' },
      })
      expect(loggerMock.error).not.toHaveBeenCalled()
    }
  })

  it('logs the full classified context with diagnostics', () => {
    const error = new SdkError('contract', 'down', {
      operation: 'claim',
      appId: 9n,
      code: 'campaign-is-not-refundable',
      txId: 'TX',
      pc: 7,
      trace: ['op 1'],
    })

    expect(() => fail(OPERATIONS.claim, error)).toThrow(error)
    expect(loggerMock.warn).toHaveBeenCalledWith('claim.failed', {
      appId: '9',
      error: {
        type: 'contract',
        code: 'campaign-is-not-refundable',
        txId: 'TX',
        message: 'down',
        name: 'SdkError',
        pc: 7,
        trace: ['op 1'],
      },
    })
    expect(loggerMock.debug).not.toHaveBeenCalled()
  })

  it('caps the diagnostic trace and omits an empty trace', () => {
    const trace = Array.from({ length: 30 }, (_, index) => `op ${String(index)}`)
    const error = new SdkError('contract', 'boom', { trace })
    expect(() => fail(OPERATIONS.pledge, error)).toThrow(error)
    expect(loggerMock.warn).toHaveBeenCalledWith('pledge.failed', {
      error: { type: 'contract', message: 'boom', name: 'SdkError', trace: trace.slice(0, 20) },
    })

    vi.clearAllMocks()
    const pcOnly = new SdkError('contract', 'boom', { pc: 4 })
    expect(() => fail(OPERATIONS.pledge, pcOnly)).toThrow(pcOnly)
    expect(loggerMock.warn).toHaveBeenCalledWith('pledge.failed', {
      error: { type: 'contract', message: 'boom', name: 'SdkError', pc: 4 },
    })

    vi.clearAllMocks()
    const emptyTrace = new SdkError('contract', 'boom', { trace: [] })
    expect(() => fail(OPERATIONS.pledge, emptyTrace)).toThrow(emptyTrace)
    expect(loggerMock.warn).toHaveBeenCalledWith('pledge.failed', {
      error: { type: 'contract', message: 'boom', name: 'SdkError' },
    })
    expect(loggerMock.debug).not.toHaveBeenCalled()
  })
})
