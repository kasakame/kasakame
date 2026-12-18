import { describe, expect, it } from 'vitest'
import { SdkError, classifyError } from './errors.js'
import { CONTRACT_ERRORS } from './generated/contract-errors.js'
import { logicError } from './test/logic-error.js'

describe('classifyError', () => {
  it('returns an existing SdkError unchanged and keeps its diagnostics', () => {
    const error = new SdkError('validation', 'bad input', { pc: 2, trace: ['op 1'] })
    expect(classifyError(error)).toBe(error)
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
    const merged = classifyError(original, { operation: 'claim', appId: 9n, txId: 'TX' })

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

    const withOperation = classifyError(base, { operation: 'claim' })
    expect(withOperation).toMatchObject({ operation: 'claim' })
    expect(withOperation.appId).toBeUndefined()
    expect(withOperation.txId).toBeUndefined()

    const withApp = classifyError(base, { appId: 9n })
    expect(withApp).toMatchObject({ appId: 9n })
    expect(withApp.operation).toBeUndefined()
    expect(withApp.txId).toBeUndefined()

    const withTx = classifyError(base, { txId: 'TX' })
    expect(withTx).toMatchObject({ txId: 'TX' })
    expect(withTx.operation).toBeUndefined()
    expect(withTx.appId).toBeUndefined()
  })

  it('keeps existing fields and skips the merge when nothing is missing', () => {
    const complete = new SdkError('contract', 'bad', { operation: 'refund', appId: 1n, txId: 'TX' })
    expect(classifyError(complete, { operation: 'claim', appId: 9n, txId: 'OTHER' })).toBe(complete)

    const partial = new SdkError('contract', 'bad', { operation: 'refund', appId: 1n })
    const merged = classifyError(partial, { operation: 'claim', appId: 9n, txId: 'TX' })

    expect(merged).toMatchObject({ operation: 'refund', appId: 1n, txId: 'TX' })
    expect(merged.cause).toBe(partial)
  })

  it('classifies a LogicError from its led details and preserves the message and diagnostics', () => {
    const error = logicError('proof does not match root', 'TX9', {
      pc: 42,
      traces: [{ source: 'assert failed', line: 7 }],
      tealLine: 0,
    })
    const classified = classifyError(error, { operation: 'refund', appId: 42n })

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
    const classified = classifyError(logicError('boom', 'TX', { program, tealLine: 15 }))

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

    expect(classifyError(error)).toMatchObject({ pc: 3, trace: ['line a', 'src', '4: four', 'pc 9'] })
  })

  it('caps trace lines at 20 and ignores unusable trace data', () => {
    const traces = Array.from({ length: 30 }, (_, index) => ({ source: `line ${String(index)}` }))
    expect(classifyError({ led: { msg: 'boom', traces } }).trace).toHaveLength(20)
    expect(classifyError({ led: { msg: 'boom', traces: [] } }).trace).toBeUndefined()
    expect(classifyError({ led: { msg: 'boom', traces: 'nope' } }).trace).toBeUndefined()
    expect(classifyError({ led: { msg: 'boom', pc: '7' } }).pc).toBeUndefined()
    expect(classifyError({ led: { msg: 'boom' }, program: ['op'], teal_line: '1' }).trace).toBeUndefined()
    expect(classifyError({ led: { msg: 'boom' }, program: [1, 2], teal_line: 1 }).trace).toBeUndefined()
    expect(classifyError({ led: { msg: 'boom' }, program: ['op'], teal_line: 30 }).trace).toBeUndefined()
  })

  it('prefers an explicit transaction id over the led one', () => {
    expect(classifyError(logicError('stale or forged frontier'), { txId: 'OVERRIDE' }).txId).toBe('OVERRIDE')
  })

  it('falls back to the error message when the led details are unusable', () => {
    const numericTx = Object.assign(new Error('campaign is not open'), { led: { msg: 'campaign is not open', txId: 7 } })
    expect(classifyError(numericTx)).toMatchObject({ type: 'contract', code: 'campaign-is-not-open' })
    expect(classifyError(numericTx).txId).toBeUndefined()

    const noLed = Object.assign(new Error('campaign is not open'), { led: 'nope' })
    expect(classifyError(noLed).type).toBe('contract')

    const noMessage = Object.assign(new Error('campaign is not open'), { led: { msg: 7 } })
    expect(classifyError(noMessage).type).toBe('contract')
  })

  it('classifies a generic simulate text by the contract message inside it', () => {
    const error = new Error('transaction ABC: logic eval error: campaign is not open. Details: pc=1')
    expect(classifyError(error)).toMatchObject({ type: 'contract', code: 'campaign-is-not-open' })
  })

  it('uses the contract message code for the SDK max-size guard', () => {
    const error = new Error('campaign reached maximum size')
    expect(classifyError(error)).toMatchObject({ type: 'contract', code: 'campaign-reached-maximum-size' })
  })

  it('generates a stable code for a contract assert without an explicit mapping', () => {
    expect(classifyError(new Error('only the creator can claim'))).toMatchObject({
      type: 'contract',
      code: 'only-the-creator-can-claim',
    })
  })

  it('classifies not-found and network failures', () => {
    const notFound = classifyError(new Error('application 123 not found'))
    expect(notFound.type).toBe('lookup')
    expect(notFound.code).toBeUndefined()
    expect(classifyError(new Error('application 123 does not exist')).type).toBe('lookup')
    const network = classifyError(new Error('fetch failed'))
    expect(network.type).toBe('network')
    expect(network.code).toBe('unreachable')
    expect(classifyError(new Error('socket hang up')).type).toBe('network')
  })

  it('classifies browser fetch failures and aborts as network', () => {
    expect(classifyError(new Error('Failed to fetch')).code).toBe('unreachable')
    expect(classifyError(new Error('Load failed')).code).toBe('unreachable')
    expect(classifyError(new Error('NetworkError when attempting to fetch resource.')).code).toBe('unreachable')
    expect(classifyError(new Error('The operation was aborted.')).code).toBe('unreachable')
    expect(classifyError(new Error('Request aborted'))).toMatchObject({ type: 'network', code: 'unreachable' })
  })

  it('inspects structured HTTP statuses before text patterns', () => {
    expect(classifyError(Object.assign(new Error('pc=404'), { status: 404 })).type).toBe('lookup')
    expect(classifyError(Object.assign(new Error('boom'), { statusCode: 429 })).code).toBe('rate-limited')
    expect(classifyError(Object.assign(new Error('boom'), { response: { status: 503 } })).code).toBe('server-error')
    expect(classifyError(Object.assign(new Error('boom'), { response: { statusCode: 408 } })).code).toBe('timeout')
    expect(classifyError(Object.assign(new Error('boom'), { status: 504 })).code).toBe('timeout')
    expect(classifyError(Object.assign(new Error('User denied'), { status: 403 })).type).toBe('unknown')
    expect(classifyError(Object.assign(new Error('boom'), { status: 302 })).type).toBe('unknown')
  })

  it('ignores arbitrary numbers outside an HTTP status context', () => {
    expect(classifyError(new Error('pc=404')).type).toBe('unknown')
    expect(classifyError(new Error('app 500')).type).toBe('unknown')
    expect(classifyError(new Error('error 429')).type).toBe('unknown')
    expect(classifyError(new Error('HTTP 404')).type).toBe('lookup')
    expect(classifyError(new Error('statusCode: 429')).code).toBe('rate-limited')
    expect(classifyError(Object.assign(new Error('boom'), { status: '404' })).type).toBe('unknown')
    expect(classifyError(Object.assign(new Error('boom'), { status: 404.5 })).type).toBe('unknown')
  })

  it('does not classify algod or HTTP 403 text as wallet rejections', () => {
    expect(classifyError(new Error('transaction rejected')).type).toBe('unknown')
    expect(classifyError(new Error('HTTP 403 Permission Denied')).type).toBe('unknown')
    expect(classifyError(new Error('logic eval error: transaction rejected')).type).toBe('unknown')
    expect(classifyError(new Error('Request rejected')).type).toBe('unknown')
    expect(classifyError(new Error('algod: request rejected')).type).toBe('unknown')
    expect(classifyError(new Error('denied')).type).toBe('unknown')
    expect(classifyError(new Error('User canceled the request')).code).toBe('dismissed')
    expect(classifyError(new Error('Request cancelled')).code).toBe('dismissed')
  })

  it('recognizes bare rejections, named aborts, and wallet aborts', () => {
    expect(classifyError(new Error('rejected')).code).toBe('rejected')
    expect(classifyError(new Error('canceled')).code).toBe('dismissed')
    expect(classifyError(Object.assign(new Error(''), { name: 'AbortError' })).code).toBe('unreachable')
    expect(classifyError(new Error('Signing aborted by user')).code).toBe('dismissed')
    expect(classifyError(new Error('User aborted the request')).code).toBe('dismissed')
  })

  it('classifies a torn indexer block as state', () => {
    expect(classifyError(new Error('pledge call X not found in its round block')).type).toBe('state')
  })

  it('classifies wallet rejections, dismissals, and session variants', () => {
    expect(classifyError(new Error('Transaction rejected by user')).type).toBe('wallet')
    expect(classifyError(new Error('Sign denied')).type).toBe('wallet')
    expect(classifyError(new Error('cancelled previous request')).type).toBe('wallet')
    expect(classifyError(new Error('User dismissed the request')).code).toBe('dismissed')
    expect(classifyError(new Error('PeraWalletConnect was not initialized correctly.')).code).toBe('not-initialized')
    expect(classifyError(new Error('Wallet session expired')).code).toBe('expired')
    expect(classifyError(new Error('Wallet has disconnected')).code).toBe('disconnected')
    expect(classifyError(new Error('No signer found for address SOMEADDRESS')).code).toBe('no-signer')
  })

  it('classifies lookup, timeout, rate-limit, and server failures', () => {
    expect(classifyError(new Error('no application found')).type).toBe('lookup')
    expect(classifyError(new Error('request timeout')).code).toBe('timeout')
    expect(classifyError(new Error('HTTP 429 too many requests')).code).toBe('rate-limited')
    expect(classifyError(new Error('HTTP 503 server error')).code).toBe('server-error')
  })

  it('keeps a contract code ahead of wallet and session text', () => {
    const error = new Error('logic eval error: campaign is not open; the wallet request was rejected')
    expect(classifyError(error)).toMatchObject({ type: 'contract', code: 'campaign-is-not-open' })
  })

  it('classifies a long not-found candidate without backtracking', () => {
    const text = 'application '.repeat(10_000)
    expect(classifyError(new Error(text)).type).toBe('unknown')
    expect(classifyError(new Error(`application ${'a'.repeat(10_000)} not found`)).type).toBe('lookup')
  })

  it('leaves an unrecognized failure unknown and preserves a non-Error message', () => {
    expect(classifyError('boom')).toMatchObject({ type: 'unknown', message: 'boom', cause: 'boom', details: 'boom' })
    const unknown = classifyError(new Error('boom'))
    expect(unknown.type).toBe('unknown')
    expect(unknown.code).toBeUndefined()
  })

  it('extracts string messages from plain objects for wallet rejections and dismissals', () => {
    const rejected = { code: 4001, message: 'User rejected the request' }
    expect(classifyError(rejected)).toMatchObject({
      type: 'wallet',
      code: 'rejected',
      message: 'User rejected the request',
      cause: rejected,
      details: rejected,
    })
    expect(classifyError({ code: -32000, message: 'modal_closed' })).toMatchObject({
      type: 'wallet',
      code: 'dismissed',
      message: 'modal_closed',
    })
    expect(classifyError({ name: 'AbortError', message: 'The user aborted a request.' })).toMatchObject({
      type: 'network',
      code: 'unreachable',
      message: 'The user aborted a request.',
    })
    expect(classifyError({ name: 'AbortError' })).toMatchObject({ type: 'network', code: 'unreachable', message: '[object Object]' })
    expect(classifyError({ code: 4001 })).toMatchObject({ type: 'unknown', message: '[object Object]' })
    expect(classifyError({ message: '' })).toMatchObject({ type: 'unknown', message: '[object Object]' })
    expect(classifyError({ message: 42 })).toMatchObject({ type: 'unknown', message: '[object Object]' })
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
      expect(classifyError(new Error(message)).code).toBe(code)
    }
    expect(classifyError(new Error('only the creator can claim')).code).toBe('only-the-creator-can-claim')
  })

  it('classifies every generated contract assert code', () => {
    const mismatched = CONTRACT_ERRORS.map(([message, code]) => ({
      message,
      code,
      classified: classifyError(new Error(message)),
    })).filter((entry) => entry.classified.code !== entry.code || entry.classified.type === 'unknown')

    expect(mismatched).toStrictEqual([])
  })
})
