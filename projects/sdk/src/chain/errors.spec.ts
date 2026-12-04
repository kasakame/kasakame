import { beforeEach, describe, expect, it, vi } from 'vitest'
import { classifyChainError, CONTRACT_ERROR_CODES, CONTRACT_ERRORS, SdkError } from '../errors.js'
import { setSdkLogger } from '../runtime/log.js'
import { loggerMock } from '../test/logger.js'
import { logicError } from '../test/logic-error.js'
import { fail } from './errors.js'

beforeEach(() => {
  setSdkLogger(loggerMock)
})

describe('SdkError', () => {
  it('carries the type, code, context, cause, and details', () => {
    const cause = new Error('boom')
    const error = new SdkError('contract', 'boom', {
      code: 'campaign-is-not-open',
      operation: 'claim',
      appId: 42n,
      txId: 'TX',
      pc: 12,
      trace: ['op 1', 'op 2 <--- Error'],
      cause,
      details: { raw: true },
    })

    expect(error).toMatchObject({
      name: 'SdkError',
      message: 'boom',
      type: 'contract',
      code: 'campaign-is-not-open',
      operation: 'claim',
      appId: 42n,
      txId: 'TX',
      pc: 12,
      trace: ['op 1', 'op 2 <--- Error'],
    })
    expect(error.cause).toBe(cause)
    expect(error.details).toStrictEqual({ raw: true })
  })

  it('leaves absent options undefined', () => {
    const error = new SdkError('unknown', 'boom')

    expect(error.code).toBeUndefined()
    expect(error.operation).toBeUndefined()
    expect(error.appId).toBeUndefined()
    expect(error.txId).toBeUndefined()
    expect(error.pc).toBeUndefined()
    expect(error.trace).toBeUndefined()
    expect(error.cause).toBeUndefined()
    expect(error.details).toBeUndefined()
  })
})

describe('CONTRACT_ERROR_CODES', () => {
  it('lists one stable code per generated assert', () => {
    expect(CONTRACT_ERROR_CODES).toContain('campaign-is-not-open')
    expect(CONTRACT_ERROR_CODES).toContain('campaign-reached-maximum-size')
    expect(CONTRACT_ERROR_CODES).toContain('stale-or-forged-frontier')
    expect(CONTRACT_ERROR_CODES).toContain('proof-does-not-match-root')
    expect(CONTRACT_ERROR_CODES).not.toContain('campaign-not-open')
    expect(CONTRACT_ERROR_CODES).not.toContain('contract')
    expect([...CONTRACT_ERROR_CODES].sort()).toStrictEqual(CONTRACT_ERROR_CODES)
    expect(new Set(CONTRACT_ERROR_CODES).size).toBe(CONTRACT_ERROR_CODES.length)
  })
})

describe('classifyChainError', () => {
  it('returns an existing SdkError unchanged and keeps its diagnostics', () => {
    const error = new SdkError('validation', 'bad input', { pc: 2, trace: ['op 1'] })
    expect(classifyChainError(error)).toBe(error)
    expect(error).toMatchObject({ pc: 2, trace: ['op 1'] })
  })

  it('fills missing context on an existing SdkError', () => {
    const raw = new Error('boom')
    const original = new SdkError('contract', 'boom', {
      code: 'campaign-is-not-open',
      pc: 3,
      trace: ['op 1'],
      cause: raw,
      details: raw,
    })
    const merged = classifyChainError(original, { operation: 'claim', appId: 9n, txId: 'TX' })

    expect(merged).not.toBe(original)
    expect(merged).toMatchObject({
      type: 'contract',
      message: 'boom',
      code: 'campaign-is-not-open',
      operation: 'claim',
      appId: 9n,
      txId: 'TX',
      pc: 3,
      trace: ['op 1'],
    })
    expect(merged.cause).toBe(original)
    expect(merged.details).toBe(raw)
    expect(original.operation).toBeUndefined()
  })

  it('merges one missing context field at a time', () => {
    const base = new SdkError('contract', 'bad')

    const withOperation = classifyChainError(base, { operation: 'claim' })
    expect(withOperation).toMatchObject({ operation: 'claim' })
    expect(withOperation.appId).toBeUndefined()
    expect(withOperation.txId).toBeUndefined()

    const withApp = classifyChainError(base, { appId: 9n })
    expect(withApp).toMatchObject({ appId: 9n })
    expect(withApp.operation).toBeUndefined()
    expect(withApp.txId).toBeUndefined()

    const withTx = classifyChainError(base, { txId: 'TX' })
    expect(withTx).toMatchObject({ txId: 'TX' })
    expect(withTx.operation).toBeUndefined()
    expect(withTx.appId).toBeUndefined()
  })

  it('keeps existing fields and skips the merge when nothing is missing', () => {
    const complete = new SdkError('contract', 'bad', { operation: 'refund', appId: 1n, txId: 'TX' })
    expect(classifyChainError(complete, { operation: 'claim', appId: 9n, txId: 'OTHER' })).toBe(complete)

    const partial = new SdkError('contract', 'bad', { operation: 'refund', appId: 1n })
    const merged = classifyChainError(partial, { operation: 'claim', appId: 9n, txId: 'TX' })

    expect(merged).toMatchObject({ operation: 'refund', appId: 1n, txId: 'TX' })
    expect(merged.cause).toBe(partial)
  })

  it('classifies a LogicError from its led details and preserves the message and diagnostics', () => {
    const error = logicError('proof does not match root', 'TX9', {
      pc: 42,
      traces: [{ source: 'assert failed', line: 7 }],
      tealLine: 0,
    })
    const classified = classifyChainError(error, { operation: 'refund', appId: 42n })

    expect(classified).toBeInstanceOf(SdkError)
    expect(classified).toMatchObject({
      type: 'contract',
      code: 'proof-does-not-match-root',
      operation: 'refund',
      appId: 42n,
      txId: 'TX9',
      pc: 42,
      trace: ['7: assert failed'],
      message: error.message,
    })
    expect(classified.cause).toBe(error)
    expect(classified.details).toBe(error)
  })

  it('extracts the TEAL window around the failing program counter', () => {
    const program = Array.from({ length: 30 }, (_, index) => `op ${String(index + 1)}`)
    const classified = classifyChainError(logicError('boom', 'TX', { program, tealLine: 15 }))

    expect(classified.pc).toBe(1)
    expect(classified.trace).toHaveLength(20)
    expect(classified.trace?.[10]).toBe('op 16 <--- Error')
  })

  it('extracts usable lines from logic-error traces when the program is unavailable', () => {
    const error: unknown = {
      led: {
        msg: 'boom',
        txId: 'TX',
        pc: 3,
        traces: ['line a', 7, { source: 'src' }, { line: 4, source: 'four' }, { pc: 9 }, {}],
      },
    }

    expect(classifyChainError(error)).toMatchObject({ pc: 3, trace: ['line a', 'src', '4: four', 'pc 9'] })
  })

  it('caps trace lines at 20 and ignores unusable trace data', () => {
    const traces = Array.from({ length: 30 }, (_, index) => ({ source: `line ${String(index)}` }))
    expect(classifyChainError({ led: { msg: 'boom', traces } }).trace).toHaveLength(20)
    expect(classifyChainError({ led: { msg: 'boom', traces: [] } }).trace).toBeUndefined()
    expect(classifyChainError({ led: { msg: 'boom', traces: 'nope' } }).trace).toBeUndefined()
    expect(classifyChainError({ led: { msg: 'boom', pc: '7' } }).pc).toBeUndefined()
    expect(classifyChainError({ led: { msg: 'boom' }, program: ['op'], teal_line: '1' }).trace).toBeUndefined()
    expect(classifyChainError({ led: { msg: 'boom' }, program: [1, 2], teal_line: 1 }).trace).toBeUndefined()
    expect(classifyChainError({ led: { msg: 'boom' }, program: ['op'], teal_line: 30 }).trace).toBeUndefined()
  })

  it('prefers an explicit transaction id over the led one', () => {
    expect(classifyChainError(logicError('stale or forged frontier'), { txId: 'OVERRIDE' }).txId).toBe('OVERRIDE')
  })

  it('falls back to the error message when the led details are unusable', () => {
    const numericTx = Object.assign(new Error('campaign is not open'), { led: { msg: 'campaign is not open', txId: 7 } })
    expect(classifyChainError(numericTx)).toMatchObject({ type: 'contract', code: 'campaign-is-not-open' })
    expect(classifyChainError(numericTx).txId).toBeUndefined()

    const noLed = Object.assign(new Error('campaign is not open'), { led: 'nope' })
    expect(classifyChainError(noLed).type).toBe('contract')

    const noMessage = Object.assign(new Error('campaign is not open'), { led: { msg: 7 } })
    expect(classifyChainError(noMessage).type).toBe('contract')
  })

  it('classifies a generic simulate text by the contract message inside it', () => {
    const error = new Error('transaction ABC: logic eval error: campaign is not open. Details: pc=1')
    expect(classifyChainError(error)).toMatchObject({ type: 'contract', code: 'campaign-is-not-open' })
  })

  it('uses the contract message code for the SDK max-size guard', () => {
    const error = new Error('campaign reached maximum size')
    expect(classifyChainError(error)).toMatchObject({ type: 'contract', code: 'campaign-reached-maximum-size' })
  })

  it('generates a stable code for a contract assert without an explicit mapping', () => {
    expect(classifyChainError(new Error('only the creator can claim'))).toMatchObject({
      type: 'contract',
      code: 'only-the-creator-can-claim',
    })
  })

  it('classifies not-found and network failures', () => {
    const notFound = classifyChainError(new Error('application 123 not found'))
    expect(notFound.type).toBe('lookup')
    expect(notFound.code).toBeUndefined()
    expect(classifyChainError(new Error('application 123 does not exist')).type).toBe('lookup')
    const network = classifyChainError(new Error('fetch failed'))
    expect(network.type).toBe('network')
    expect(network.code).toBe('unreachable')
    expect(classifyChainError(new Error('socket hang up')).type).toBe('network')
  })

  it('classifies wallet rejections, dismissals, and session variants', () => {
    expect(classifyChainError(new Error('Transaction rejected by user')).type).toBe('wallet')
    expect(classifyChainError(new Error('Sign denied')).type).toBe('wallet')
    expect(classifyChainError(new Error('cancelled previous request')).type).toBe('wallet')
    expect(classifyChainError(new Error('User dismissed the request')).code).toBe('dismissed')
    expect(classifyChainError(new Error('PeraWalletConnect was not initialized correctly.')).code).toBe('not-initialized')
    expect(classifyChainError(new Error('Wallet session expired')).code).toBe('expired')
    expect(classifyChainError(new Error('Wallet has disconnected')).code).toBe('disconnected')
    expect(classifyChainError(new Error('No signer found for address SOMEADDRESS')).code).toBe('no-signer')
  })

  it('classifies lookup, timeout, rate-limit, and server failures', () => {
    expect(classifyChainError(new Error('no application found')).type).toBe('lookup')
    expect(classifyChainError(new Error('request timeout')).code).toBe('timeout')
    expect(classifyChainError(new Error('HTTP 429 too many requests')).code).toBe('rate-limited')
    expect(classifyChainError(new Error('HTTP 503 server error')).code).toBe('server-error')
  })

  it('keeps a contract code ahead of wallet and session text', () => {
    const error = new Error('logic eval error: campaign is not open; the wallet request was rejected')
    expect(classifyChainError(error)).toMatchObject({ type: 'contract', code: 'campaign-is-not-open' })
  })

  it('classifies a long not-found candidate without backtracking', () => {
    const text = 'application '.repeat(10_000)
    expect(classifyChainError(new Error(text)).type).toBe('unknown')
    expect(classifyChainError(new Error(`application ${'a'.repeat(10_000)} not found`)).type).toBe('lookup')
  })

  it('leaves a non-chain failure unknown and preserves a non-Error message', () => {
    expect(classifyChainError('boom')).toMatchObject({ type: 'unknown', message: 'boom', cause: 'boom', details: 'boom' })
    const unknown = classifyChainError(new Error('boom'))
    expect(unknown.type).toBe('unknown')
    expect(unknown.code).toBeUndefined()
  })

  it('keeps the consumer-facing codes stable', () => {
    const messages: Readonly<Record<string, string>> = {
      'campaign-is-not-open': 'campaign is not open',
      'campaign-is-not-refundable': 'campaign is not refundable',
      'pledging-is-closed': 'pledging is closed',
      'goal-not-reached': 'goal not reached',
      'goal-was-reached-no-refunds': 'goal was reached, no refunds',
      'deadline-has-not-passed': 'deadline has not passed',
      'refund-window-closed': 'refund window closed',
      'refund-window-still-open': 'refund window still open',
      'campaign-reached-maximum-size': 'campaign reached maximum size',
      'cancel-would-drop-below-goal-in-the-final-day': 'cancel would drop below goal in the final day',
      'campaign-already-registered': 'campaign already registered',
      'campaign-not-registered': 'campaign not registered',
      'not-an-official-kasakame-campaign': 'not an official kasakame campaign',
      'campaign-is-still-live': 'campaign is still live',
      'already-claimed': 'already claimed',
    }
    for (const [code, message] of Object.entries(messages)) {
      expect(classifyChainError(new Error(message)).code).toBe(code)
    }
    expect(classifyChainError(new Error('only the creator can claim')).code).toBe('only-the-creator-can-claim')
  })

  it('classifies every generated contract assert code', () => {
    const mismatched = CONTRACT_ERRORS.map(([message, code]) => ({
      message,
      code,
      classified: classifyChainError(new Error(message)),
    })).filter((entry) => entry.classified.code !== entry.code || entry.classified.type === 'unknown')

    expect(mismatched).toStrictEqual([])
  })
})

describe('fail', () => {
  it('logs a bare failure without optional context', () => {
    const error = new SdkError('unknown', 'boom')

    expect(() => fail('pledge', error)).toThrow(error)
    expect(loggerMock.error).toHaveBeenCalledWith('pledge.failed', {
      error: { type: 'unknown', message: 'boom', name: 'SdkError' },
    })
  })

  it('uses the read failure event for a read operation', () => {
    const error = new SdkError('lookup', 'missing')

    expect(() => fail('getCampaign', error)).toThrow(error)
    expect(loggerMock.warn).toHaveBeenCalledWith('campaign.read.failed', {
      error: { type: 'lookup', message: 'missing', name: 'SdkError' },
    })
  })

  it('logs wallet and session failures at warn', () => {
    for (const type of ['wallet', 'session'] as const) {
      vi.clearAllMocks()
      const error = new SdkError(type, type)
      expect(() => fail('pledge', error)).toThrow(error)
      expect(loggerMock.warn).toHaveBeenCalledWith('pledge.failed', {
        error: { type, message: type, name: 'SdkError' },
      })
      expect(loggerMock.error).not.toHaveBeenCalled()
    }
  })

  it('logs the full classified context and a debug diagnostic', () => {
    const error = new SdkError('contract', 'down', {
      operation: 'claim',
      appId: 9n,
      code: 'campaign-is-not-refundable',
      txId: 'TX',
      pc: 7,
      trace: ['op 1'],
    })

    expect(() => fail('claim', error)).toThrow(error)
    expect(loggerMock.debug).toHaveBeenCalledWith('contract.diagnostic', {
      operation: 'claim',
      appId: '9',
      txId: 'TX',
      pc: 7,
      trace: ['op 1'],
    })
    expect(loggerMock.warn).toHaveBeenCalledWith('claim.failed', {
      appId: '9',
      error: { type: 'contract', code: 'campaign-is-not-refundable', txId: 'TX', message: 'down', name: 'SdkError' },
    })
  })

  it('caps the diagnostic trace and skips an empty trace', () => {
    const trace = Array.from({ length: 30 }, (_, index) => `op ${String(index)}`)
    const error = new SdkError('contract', 'boom', { trace })
    expect(() => fail('pledge', error)).toThrow(error)
    expect(loggerMock.debug).toHaveBeenCalledWith('contract.diagnostic', { trace: trace.slice(0, 20) })

    vi.clearAllMocks()
    const pcOnly = new SdkError('contract', 'boom', { pc: 4 })
    expect(() => fail('pledge', pcOnly)).toThrow(pcOnly)
    expect(loggerMock.debug).toHaveBeenCalledWith('contract.diagnostic', { pc: 4 })

    vi.clearAllMocks()
    const emptyTrace = new SdkError('contract', 'boom', { trace: [] })
    expect(() => fail('pledge', emptyTrace)).toThrow(emptyTrace)
    expect(loggerMock.debug).not.toHaveBeenCalled()
  })
})
