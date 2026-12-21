import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../test/fetch'
import { DEV_LOG_ENDPOINT, formatLogValue, installDevLogForwarding } from './devLogClient'

let cleanup: (() => void) | undefined

function requestBody(init: RequestInit | undefined): string {
  if (typeof init?.body !== 'string') throw new Error('expected a string JSON request body')
  return init.body
}

afterEach(() => {
  cleanup?.()
  cleanup = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('formatLogValue', () => {
  it('formats primitives, errors, bigint, circular objects, and unserializable values', () => {
    const failure = new Error('boom')
    const noStack = new Error('no-stack')
    Object.defineProperty(noStack, 'stack', { value: undefined })
    const circular: Record<string, unknown> = {
      nil: null,
      big: 1n,
      fn: () => 'x',
      sym: Symbol('s'),
      failure: new Error('inner'),
    }
    circular['self'] = circular

    expect(formatLogValue('text')).toBe('text')
    expect(formatLogValue(42n)).toBe('42n')
    expect(formatLogValue(failure)).toContain('Error: boom')
    expect(formatLogValue(noStack)).toBe('Error: no-stack')
    const formatted = formatLogValue(circular)
    expect(formatted).toContain('"nil":null')
    expect(formatted).toContain('"big":"1"')
    expect(formatted).toContain('"fn":"() =>')
    expect(formatted).toContain('"sym":"Symbol(s)"')
    expect(formatted).toContain('"self":"[Circular]"')
    expect(formatted).toContain('"name":"Error"')
    expect(formatLogValue(undefined)).toBe('undefined')
    expect(formatLogValue(Symbol('s'))).toBe('Symbol(s)')
    expect(formatLogValue({ toJSON: () => undefined })).toBe('undefined')
    expect(
      formatLogValue({
        toJSON: () => {
          throw new Error('boom')
        },
      }),
    ).toBe('[Unserializable]')
  })
})

describe('installDevLogForwarding', () => {
  it('mirrors every console channel to the dev endpoint and preserves the original call', () => {
    const fetchMock = mockFetch().mockResolvedValue({ json: () => Promise.resolve({}) })
    vi.stubGlobal('fetch', fetchMock)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    cleanup = installDevLogForwarding()
    const failure = new Error('boom')
    console.debug('[kasakame:connect]', { walletId: 'defly', error: failure })
    console.log('raw', 42)
    console.info('info')
    console.warn('warn')
    console.error('error')

    expect(debug).toHaveBeenCalledWith('[kasakame:connect]', { walletId: 'defly', error: failure })
    expect(log).toHaveBeenCalledWith('raw', 42)
    expect(info).toHaveBeenCalledWith('info')
    expect(warn).toHaveBeenCalledWith('warn')
    expect(error).toHaveBeenCalledWith('error')
    expect(fetchMock).toHaveBeenCalledTimes(5)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(DEV_LOG_ENDPOINT)
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
    })
    const bodies = fetchMock.mock.calls.map(([, init]) => requestBody(init))
    expect(bodies[0]).toContain('"level":"debug"')
    expect(bodies[0]).toContain('[kasakame:connect]')
    expect(bodies[0]).toContain('walletId')
    expect(bodies[0]).toContain('defly')
    expect(bodies.slice(1)).toStrictEqual([
      JSON.stringify({ level: 'log', message: 'raw 42' }),
      JSON.stringify({ level: 'info', message: 'info' }),
      JSON.stringify({ level: 'warn', message: 'warn' }),
      JSON.stringify({ level: 'error', message: 'error' }),
    ])
  })

  it('uses a custom endpoint and is safe when fetch throws or rejects', async () => {
    const fetchMock = mockFetch()
      .mockImplementationOnce(() => {
        throw new Error('offline')
      })
      .mockRejectedValueOnce(new Error('offline'))
    vi.stubGlobal('fetch', fetchMock)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    cleanup = installDevLogForwarding('/custom-log')
    expect(() => {
      console.log('first')
    }).not.toThrow()
    expect(() => {
      console.log('second')
    }).not.toThrow()
    await Promise.resolve()
    await Promise.resolve()

    expect(log).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/custom-log', expect.anything())
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/custom-log', expect.anything())
  })

  it('forwards uncaught errors and unhandled rejections', () => {
    const fetchMock = mockFetch().mockResolvedValue({ json: () => Promise.resolve({}) })
    vi.stubGlobal('fetch', fetchMock)
    cleanup = installDevLogForwarding()

    const failure = new Error('uncaught')
    globalThis.dispatchEvent(Object.assign(new Event('error'), { error: failure, message: '' }))
    globalThis.dispatchEvent(Object.assign(new Event('error'), { message: 'plain failure' }))
    const rejection = Object.assign(new Event('unhandledrejection'), { reason: new Error('rejected') })
    globalThis.dispatchEvent(rejection)

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(requestBody(fetchMock.mock.calls[0]?.[1])).toContain('Uncaught error: Error: uncaught')
    expect(requestBody(fetchMock.mock.calls[1]?.[1])).toContain('Uncaught error: plain failure')
    expect(requestBody(fetchMock.mock.calls[2]?.[1])).toContain('Unhandled rejection: Error: rejected')
  })

  it('restores console methods and removes listeners on cleanup', () => {
    const fetchMock = mockFetch().mockResolvedValue({ json: () => Promise.resolve({}) })
    vi.stubGlobal('fetch', fetchMock)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    cleanup = installDevLogForwarding()
    expect(console.log).not.toBe(log)
    console.log('before')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    cleanup()
    cleanup = undefined
    expect(console.log).toBe(log)
    log.mockClear()
    console.log('after')
    globalThis.dispatchEvent(Object.assign(new Event('error'), { message: 'ignored' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith('after')
  })
})
