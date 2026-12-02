import { LogicError } from '@algorandfoundation/algokit-utils/types/logic-error'
import assert from 'node:assert/strict'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CONTRACT_ERROR_MESSAGES } from '../generated/contract-errors.js'
import { loggerMock } from '../runtime/test-fixtures.js'
import {
  classifyChainError,
  CONTRACT_ERROR_CODES,
  isAlreadyRegisteredError,
  isCampaignRoutingError,
  isStaleProofError,
  SdkError,
  submitWithClassification,
  submitWithFreshProof,
  throwSdkError,
} from './errors.js'

vi.mock('../runtime/log.js', async () => (await import('../runtime/test-fixtures.js')).runtimeLogModule)

beforeEach(() => {
  vi.clearAllMocks()
})

function logicError(
  message: string,
  txId = 'TX',
  options: { pc?: number; traces?: Record<string, unknown>[]; program?: string[]; tealLine?: number } = {},
): LogicError {
  return new LogicError(
    { txId, pc: options.pc ?? 1, msg: message, desc: 'desc', traces: options.traces ?? [] },
    options.program ?? ['#pragma'],
    () => options.tealLine ?? 1,
  )
}

describe('SdkError', () => {
  it('carries the type, code, context, cause, and details', () => {
    const cause = new Error('boom')
    const error = new SdkError('chain-state', 'boom', {
      code: 'some-code',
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
      type: 'chain-state',
      code: 'some-code',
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
    expect(CONTRACT_ERROR_CODES).toContain('campaign-not-open')
    expect(CONTRACT_ERROR_CODES).toContain('campaign-max-size')
    expect(CONTRACT_ERROR_CODES).toContain('stale-proof')
    expect(CONTRACT_ERROR_CODES).not.toContain('campaign-reached-maximum-size')
    expect(CONTRACT_ERROR_CODES).not.toContain('proof-does-not-match-root')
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
    const original = new SdkError('chain-state', 'boom', {
      code: 'some-code',
      pc: 3,
      trace: ['op 1'],
      cause: raw,
      details: raw,
    })
    const merged = classifyChainError(original, { operation: 'claim', appId: 9n, txId: 'TX' })

    expect(merged).not.toBe(original)
    expect(merged).toMatchObject({
      type: 'chain-state',
      message: 'boom',
      code: 'some-code',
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
    const base = new SdkError('routing', 'bad')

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
    const complete = new SdkError('routing', 'bad', { operation: 'refund', appId: 1n, txId: 'TX' })
    expect(classifyChainError(complete, { operation: 'claim', appId: 9n, txId: 'OTHER' })).toBe(complete)

    const partial = new SdkError('routing', 'bad', { operation: 'refund', appId: 1n })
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
      type: 'stale-proof',
      code: 'stale-proof',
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
    expect(classifyChainError(numericTx)).toMatchObject({ type: 'routing', code: 'campaign-not-open' })
    expect(classifyChainError(numericTx).txId).toBeUndefined()

    const noLed = Object.assign(new Error('campaign is not open'), { led: 'nope' })
    expect(classifyChainError(noLed).type).toBe('routing')

    const noMessage = Object.assign(new Error('campaign is not open'), { led: { msg: 7 } })
    expect(classifyChainError(noMessage).type).toBe('routing')
  })

  it('classifies a generic simulate text by the contract message inside it', () => {
    const error = new Error('transaction ABC: logic eval error: campaign is not open. Details: pc=1')
    expect(classifyChainError(error)).toMatchObject({ type: 'routing', code: 'campaign-not-open' })
  })

  it('uses an explicit code for the SDK max-size guard', () => {
    const error = new Error('campaign reached its maximum size; it can no longer accept pledges')
    expect(classifyChainError(error)).toMatchObject({ type: 'chain-state', code: 'campaign-max-size' })
  })

  it('generates a stable code for a contract assert without an explicit mapping', () => {
    expect(classifyChainError(new Error('only the creator can claim'))).toMatchObject({
      type: 'chain-state',
      code: 'only-the-creator-can-claim',
    })
  })

  it('classifies not-found and network failures', () => {
    const notFound = classifyChainError(new Error('application 123 not found'))
    expect(notFound.type).toBe('not-found')
    expect(notFound.code).toBeUndefined()
    expect(classifyChainError(new Error('application 123 does not exist')).type).toBe('not-found')
    const network = classifyChainError(new Error('fetch failed'))
    expect(network.type).toBe('network')
    expect(network.code).toBeUndefined()
    expect(classifyChainError(new Error('socket hang up')).type).toBe('network')
  })

  it('classifies a long not-found candidate without backtracking', () => {
    const text = 'application '.repeat(10_000)
    expect(classifyChainError(new Error(text)).type).toBe('unknown')
    expect(classifyChainError(new Error(`application ${'a'.repeat(10_000)} not found`)).type).toBe('not-found')
  })

  it('leaves a non-chain failure unknown and preserves a non-Error message', () => {
    expect(classifyChainError('boom')).toMatchObject({ type: 'unknown', message: 'boom', cause: 'boom', details: 'boom' })
    const unknown = classifyChainError(new Error('boom'))
    expect(unknown.type).toBe('unknown')
    expect(unknown.code).toBeUndefined()
  })

  it('keeps the consumer-facing codes stable', () => {
    const messages: Readonly<Record<string, string>> = {
      'campaign-not-open': 'campaign is not open',
      'campaign-not-refundable': 'campaign is not refundable',
      'pledging-closed': 'pledging is closed',
      'goal-not-reached': 'goal not reached',
      'goal-was-reached-no-refunds': 'goal was reached, no refunds',
      'deadline-not-passed': 'deadline has not passed',
      'refund-window-closed': 'refund window closed',
      'refund-window-open': 'refund window still open',
      'campaign-max-size': 'campaign reached maximum size',
      'cancel-final-day-goal': 'cancel would drop below goal in the final day',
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

  it('classifies every generated contract assert message', () => {
    const unclassified = CONTRACT_ERROR_MESSAGES.map((message) => ({ message, classified: classifyChainError(new Error(message)) })).filter(
      (entry) => entry.classified.code === undefined || entry.classified.type === 'unknown',
    )

    expect(unclassified).toStrictEqual([])
  })
})

describe('compatibility predicates', () => {
  it('isStaleProofError matches stale proofs only', () => {
    expect(isStaleProofError(new Error('stale or forged frontier'))).toBe(true)
    expect(isStaleProofError(logicError('proof does not match root'))).toBe(true)
    expect(isStaleProofError(new Error('boom'))).toBe(false)
    expect(isStaleProofError('boom')).toBe(false)
  })

  it('isCampaignRoutingError matches routing and not-found failures', () => {
    expect(isCampaignRoutingError(new Error('campaign is not open'))).toBe(true)
    expect(isCampaignRoutingError(new Error('application 9 not found'))).toBe(true)
    expect(isCampaignRoutingError(new Error('boom'))).toBe(false)
  })

  it('isAlreadyRegisteredError matches the registration assert only', () => {
    expect(isAlreadyRegisteredError(new Error('campaign already registered'))).toBe(true)
    expect(isAlreadyRegisteredError(new Error('boom'))).toBe(false)
  })
})

describe('throwSdkError', () => {
  it('logs a bare failure without optional context', () => {
    const error = new SdkError('unknown', 'boom')

    expect(() => throwSdkError('pledge', error)).toThrow(error)
    expect(loggerMock.error).toHaveBeenCalledWith('pledge.failed', {
      error: { type: 'unknown', message: 'boom', name: 'SdkError' },
    })
  })

  it('uses the read failure event for a read operation', () => {
    const error = new SdkError('not-found', 'missing')

    expect(() => throwSdkError('getCampaign', error)).toThrow(error)
    expect(loggerMock.warn).toHaveBeenCalledWith('campaign.read.failed', {
      error: { type: 'not-found', message: 'missing', name: 'SdkError' },
    })
  })

  it('logs the full classified context and a debug diagnostic', () => {
    const error = new SdkError('network', 'down', {
      operation: 'claim',
      appId: 9n,
      code: 'offline',
      txId: 'TX',
      pc: 7,
      trace: ['op 1'],
    })

    expect(() => throwSdkError('claim', error)).toThrow(error)
    expect(loggerMock.debug).toHaveBeenCalledWith('contract.diagnostic', {
      operation: 'claim',
      appId: '9',
      txId: 'TX',
      pc: 7,
      trace: ['op 1'],
    })
    expect(loggerMock.error).toHaveBeenCalledWith('claim.failed', {
      appId: '9',
      error: { type: 'network', code: 'offline', txId: 'TX', message: 'down', name: 'SdkError' },
    })
  })

  it('caps the diagnostic trace and skips an empty trace', () => {
    const trace = Array.from({ length: 30 }, (_, index) => `op ${String(index)}`)
    const error = new SdkError('chain-state', 'boom', { trace })
    expect(() => throwSdkError('pledge', error)).toThrow(error)
    expect(loggerMock.debug).toHaveBeenCalledWith('contract.diagnostic', { trace: trace.slice(0, 20) })

    vi.clearAllMocks()
    const pcOnly = new SdkError('chain-state', 'boom', { pc: 4 })
    expect(() => throwSdkError('pledge', pcOnly)).toThrow(pcOnly)
    expect(loggerMock.debug).toHaveBeenCalledWith('contract.diagnostic', { pc: 4 })

    vi.clearAllMocks()
    const emptyTrace = new SdkError('chain-state', 'boom', { trace: [] })
    expect(() => throwSdkError('pledge', emptyTrace)).toThrow(emptyTrace)
    expect(loggerMock.debug).not.toHaveBeenCalled()
  })
})

describe('submission wrappers', () => {
  it('submitWithClassification returns the result or throws a typed failure', async () => {
    await expect(submitWithClassification('claim', () => Promise.resolve('ok'), 9n)).resolves.toBe('ok')

    const withApp = await submitWithClassification('claim', () => Promise.reject(new Error('campaign is not open')), 9n).catch(
      (error: unknown) => error,
    )
    expect(withApp).toMatchObject({ type: 'routing', operation: 'claim', appId: 9n })
    expect(loggerMock.warn).toHaveBeenCalledWith('claim.failed', {
      appId: '9',
      error: { type: 'routing', code: 'campaign-not-open', message: 'campaign is not open', name: 'SdkError' },
    })

    const withoutApp = await submitWithClassification('createCampaign', () => Promise.reject(new Error('boom'))).catch(
      (error: unknown) => error,
    )
    expect(withoutApp).toBeInstanceOf(SdkError)
    expect(withoutApp).toMatchObject({ type: 'unknown', operation: 'createCampaign' })
    assert(withoutApp instanceof SdkError)
    expect(withoutApp.appId).toBeUndefined()
    expect(loggerMock.error).toHaveBeenCalledWith('campaign.create.failed', {
      error: { type: 'unknown', message: 'boom', name: 'SdkError' },
    })
  })

  it('submitWithFreshProof retries a stale proof once', async () => {
    let calls = 0
    const run = (): Promise<string> => {
      calls += 1
      if (calls === 1) return Promise.reject(new Error('stale or forged frontier'))
      return Promise.resolve('ok')
    }

    await expect(submitWithFreshProof(run, 'pledge', 9n)).resolves.toBe('ok')
    expect(calls).toBe(2)
    expect(loggerMock.debug).toHaveBeenCalledWith('pledge.proof-retry', {
      appId: '9',
      message: 'stale or forged frontier',
    })
    expect(loggerMock.warn).not.toHaveBeenCalled()
  })

  it('includes the leaf context and tx id in the stale-proof retry event', async () => {
    let calls = 0
    const failure = logicError('stale or forged frontier', 'TX1', { tealLine: 0 })
    const run = (): Promise<string> => {
      calls += 1
      if (calls === 1) return Promise.reject(failure)
      return Promise.resolve('ok')
    }

    await expect(submitWithFreshProof(run, 'cancelPledge', 9n, { position: 3, amount: 1_000_000n })).resolves.toBe('ok')
    expect(loggerMock.debug).toHaveBeenCalledWith('pledge.cancel.proof-retry', {
      appId: '9',
      position: 3,
      amount: '1000000',
      message: failure.message,
      txId: 'TX1',
    })
  })

  it('submitWithFreshProof surfaces a second stale proof', async () => {
    const failure = await submitWithFreshProof(() => Promise.reject(new Error('stale or forged frontier')), 'cancelPledge', 9n).catch(
      (error: unknown) => error,
    )

    expect(failure).toMatchObject({ type: 'stale-proof', operation: 'cancelPledge', appId: 9n })
  })

  it('submitWithFreshProof does not retry another failure', async () => {
    let calls = 0
    const failure = await submitWithFreshProof(
      () => {
        calls += 1
        return Promise.reject(new Error('boom'))
      },
      'refund',
      9n,
    ).catch((error: unknown) => error)

    expect(failure).toMatchObject({ type: 'unknown', operation: 'refund', appId: 9n })
    expect(calls).toBe(1)
  })
})
