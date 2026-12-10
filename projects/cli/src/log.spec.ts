import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSdkLogWriter, logCli, serializeLogContext, setCliLogLevel } from './log.js'

afterEach(() => {
  setCliLogLevel(undefined)
  vi.restoreAllMocks()
})

describe('serializeLogContext', () => {
  it('serializes bigint, Error with cause, shared references, and circular structures', () => {
    const shared = { amount: 500n }
    const circular: Record<string, unknown> = { label: 'loop' }
    circular.self = circular
    const list: unknown[] = [1n]
    list.push(list)
    const nestedError = new Error('outer', { cause: new Error('inner') })

    const parsed: unknown = JSON.parse(
      serializeLogContext({
        first: shared,
        second: shared,
        circular,
        list,
        nestedError,
        bareError: new Error('plain'),
        empty: null,
      }),
    )

    expect(parsed).toStrictEqual({
      first: { amount: '500' },
      second: { amount: '500' },
      circular: { label: 'loop', self: '[Circular]' },
      list: ['1', '[Circular]'],
      nestedError: { name: 'Error', message: 'outer', cause: { name: 'Error', message: 'inner' } },
      bareError: { name: 'Error', message: 'plain' },
      empty: null,
    })
  })
})

describe('createSdkLogWriter', () => {
  it('swallows sink and serialization failures without throwing', () => {
    const throwingSink = createSdkLogWriter(() => {
      throw new Error('EPIPE')
    })
    const poisoned: Record<string, unknown> = {}
    Object.defineProperty(poisoned, 'boom', {
      enumerable: true,
      get() {
        throw new Error('getter failed')
      },
    })
    const safeLines: string[] = []
    const writer = createSdkLogWriter((line) => {
      safeLines.push(line)
    })

    expect(() => {
      throwingSink.info('sdk.configured')
      writer.error('refund.failed', poisoned)
      writer.debug('refund.reroute', { appId: 42n })
    }).not.toThrow()
    expect(safeLines).toStrictEqual(['[sdk:debug] refund.reroute {"appId":"42"}'])
  })
})

describe('logCli', () => {
  it('writes nothing when disabled and filters by level when enabled', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    logCli('error', 'cli.start', { command: 'refund' })
    expect(errorSpy).not.toHaveBeenCalled()

    setCliLogLevel('warn')
    logCli('debug', 'cli.start', { command: 'refund' })
    logCli('info', 'cli.info')
    logCli('warn', 'cli.warn', { count: 1n })
    logCli('error', 'cli.error')

    expect(errorSpy).toHaveBeenCalledTimes(2)
    expect(errorSpy).toHaveBeenNthCalledWith(1, '[cli:warn] cli.warn {"count":"1"}')
    expect(errorSpy).toHaveBeenNthCalledWith(2, '[cli:error] cli.error')
  })
})
