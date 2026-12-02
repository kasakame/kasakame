import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCaptureLogger, createLevelLogger, sdkLogger, setSdkLogger } from './log.js'

afterEach(() => {
  setSdkLogger(undefined)
})

describe('sdkLogger', () => {
  it('defaults to a no-op logger', () => {
    const logger = sdkLogger()

    expect(() => {
      logger.debug('event')
      logger.info('event')
      logger.warn('event')
      logger.error('event')
    }).not.toThrow()
  })

  it('returns the configured logger', () => {
    const logger = {
      debug: vi.fn<(...args: unknown[]) => unknown>(),
      info: vi.fn<(...args: unknown[]) => unknown>(),
      warn: vi.fn<(...args: unknown[]) => unknown>(),
      error: vi.fn<(...args: unknown[]) => unknown>(),
    }
    setSdkLogger(logger)

    expect(sdkLogger()).toBe(logger)
  })
})

describe('createLevelLogger', () => {
  it('drops events below the minimum level', () => {
    const sink = {
      debug: vi.fn<(...args: unknown[]) => unknown>(),
      info: vi.fn<(...args: unknown[]) => unknown>(),
      warn: vi.fn<(...args: unknown[]) => unknown>(),
      error: vi.fn<(...args: unknown[]) => unknown>(),
    }
    const logger = createLevelLogger('warn', sink)

    logger.debug('event', { a: 1 })
    logger.info('event', { a: 1 })
    logger.warn('event', { a: 1 })
    logger.error('event', { a: 1 })

    expect(sink.debug).not.toHaveBeenCalled()
    expect(sink.info).not.toHaveBeenCalled()
    expect(sink.warn).toHaveBeenCalledWith('event', { a: 1 })
    expect(sink.error).toHaveBeenCalledWith('event', { a: 1 })
  })

  it('passes every level at debug', () => {
    const sink = {
      debug: vi.fn<(...args: unknown[]) => unknown>(),
      info: vi.fn<(...args: unknown[]) => unknown>(),
      warn: vi.fn<(...args: unknown[]) => unknown>(),
      error: vi.fn<(...args: unknown[]) => unknown>(),
    }
    const logger = createLevelLogger('debug', sink)

    logger.debug('event')
    logger.info('event')
    logger.warn('event')
    logger.error('event')

    expect(sink.debug).toHaveBeenCalledOnce()
    expect(sink.info).toHaveBeenCalledOnce()
    expect(sink.warn).toHaveBeenCalledOnce()
    expect(sink.error).toHaveBeenCalledOnce()
  })

  it('prints only errors at the error level', () => {
    const sink = {
      debug: vi.fn<(...args: unknown[]) => unknown>(),
      info: vi.fn<(...args: unknown[]) => unknown>(),
      warn: vi.fn<(...args: unknown[]) => unknown>(),
      error: vi.fn<(...args: unknown[]) => unknown>(),
    }
    const logger = createLevelLogger('error', sink)

    logger.warn('event')
    logger.error('event')

    expect(sink.warn).not.toHaveBeenCalled()
    expect(sink.error).toHaveBeenCalledOnce()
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
