import { Config } from '@algorandfoundation/algokit-utils'
import { consoleLogger, infoConsoleLogger, nullLogger, warningConsoleLogger } from '@algorandfoundation/algokit-utils/types/logging'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { configureTestLogging, createCaptureLogger, testLogLevel } from './logging.js'

const configure = vi.spyOn(Config, 'configure').mockImplementation(() => undefined)

afterEach(() => {
  vi.unstubAllEnvs()
  configure.mockClear()
})

describe('testLogLevel', () => {
  it('defaults to silent', () => {
    vi.stubEnv('KASAKAME_TEST_LOG', '')
    expect(testLogLevel()).toBe('silent')
  })

  it.each(['info', 'warn', 'error', 'debug'] as const)('accepts %s', (level) => {
    vi.stubEnv('KASAKAME_TEST_LOG', level)
    expect(testLogLevel()).toBe(level)
  })

  it('rejects an unknown level', () => {
    vi.stubEnv('KASAKAME_TEST_LOG', 'verbose')
    expect(() => testLogLevel()).toThrow('KASAKAME_TEST_LOG=verbose must be silent, info, warn, error, or debug')
  })
})

describe('configureTestLogging', () => {
  it('defaults to silent', () => {
    vi.stubEnv('KASAKAME_TEST_LOG', '')
    configureTestLogging()
    expect(configure).toHaveBeenCalledWith({ logger: nullLogger })
  })

  it('uses the info logger', () => {
    vi.stubEnv('KASAKAME_TEST_LOG', 'info')
    configureTestLogging()
    expect(configure).toHaveBeenCalledWith({ logger: infoConsoleLogger })
  })

  it('uses the warn logger', () => {
    vi.stubEnv('KASAKAME_TEST_LOG', 'warn')
    configureTestLogging()
    expect(configure).toHaveBeenCalledWith({ logger: warningConsoleLogger })
  })

  it('uses an error-only logger', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubEnv('KASAKAME_TEST_LOG', 'error')
    configureTestLogging()

    const logger = configure.mock.calls[0]?.[0]?.logger
    logger?.warn('warn event')
    logger?.error('error event')

    expect(warn).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith('error event')
    warn.mockRestore()
    error.mockRestore()
  })

  it('uses the debug logger', () => {
    vi.stubEnv('KASAKAME_TEST_LOG', 'debug')
    configureTestLogging()
    expect(configure).toHaveBeenCalledWith({ logger: consoleLogger })
  })

  it('rejects an unknown level', () => {
    vi.stubEnv('KASAKAME_TEST_LOG', 'verbose')
    expect(() => {
      configureTestLogging()
    }).toThrow('KASAKAME_TEST_LOG=verbose must be silent, info, warn, error, or debug')
  })
})

describe('createCaptureLogger', () => {
  it('records every level with its context', () => {
    const { logger, events } = createCaptureLogger()

    logger.debug('debug.event', { a: 1 })
    logger.info('info.event')
    logger.warn('warn.event', { b: 2 })
    logger.error('error.event', { c: 3 })

    expect(events).toStrictEqual([
      { level: 'debug', event: 'debug.event', context: { a: 1 } },
      { level: 'info', event: 'info.event' },
      { level: 'warn', event: 'warn.event', context: { b: 2 } },
      { level: 'error', event: 'error.event', context: { c: 3 } },
    ])
  })
})
