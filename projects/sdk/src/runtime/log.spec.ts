import { afterEach, describe, expect, it, vi } from 'vitest'
import { submitWithClassification } from '../transactions/errors.js'
import { readWithClassification } from '../transactions/read.js'
import type { SdkLogger } from './log.js'
import { createLevelLogger, sdkLogger, setSdkLogger } from './log.js'
import { SdkError } from './sdk-error.js'

afterEach(() => {
  setSdkLogger(undefined)
})

/**
 * Build a logger whose every method throws.
 *
 * @returns The logger and its method spies.
 */
function throwingLogger() {
  const debug = vi.fn<SdkLogger['debug']>(() => {
    throw new Error('sink failed')
  })
  const info = vi.fn<SdkLogger['info']>(() => {
    throw new Error('sink failed')
  })
  const warn = vi.fn<SdkLogger['warn']>(() => {
    throw new Error('sink failed')
  })
  const error = vi.fn<SdkLogger['error']>(() => {
    throw new Error('sink failed')
  })
  return { logger: { debug, info, warn, error }, debug, info, warn, error }
}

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

  it('forwards to the configured logger', () => {
    const logger = {
      debug: vi.fn<(...args: unknown[]) => unknown>(),
      info: vi.fn<(...args: unknown[]) => unknown>(),
      warn: vi.fn<(...args: unknown[]) => unknown>(),
      error: vi.fn<(...args: unknown[]) => unknown>(),
    }
    setSdkLogger(logger)

    sdkLogger().info('event', { a: 1 })

    expect(logger.info).toHaveBeenCalledWith('event', { a: 1 })
  })
})

describe('setSdkLogger', () => {
  it('guards every level so a throwing sink cannot propagate', () => {
    const { logger, debug, info, warn, error } = throwingLogger()
    setSdkLogger(logger)

    const active = sdkLogger()
    expect(() => {
      active.debug('debug.event')
      active.info('info.event')
      active.warn('warn.event')
      active.error('error.event')
    }).not.toThrow()

    expect(debug).toHaveBeenCalledOnce()
    expect(info).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledOnce()
    expect(error).toHaveBeenCalledOnce()
  })

  it('keeps a classified read failure when the sink throws', async () => {
    const { logger, warn } = throwingLogger()
    setSdkLogger(logger)

    const failure = await readWithClassification({ operation: 'listCampaigns' }, () =>
      Promise.reject(new Error('campaign is not open')),
    ).catch((caught: unknown) => caught)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'routing', operation: 'listCampaigns' })
    expect(warn).toHaveBeenCalledOnce()
  })

  it('keeps a classified write failure when the sink throws', async () => {
    const { logger, warn } = throwingLogger()
    setSdkLogger(logger)

    const failure = await submitWithClassification('claim', () => Promise.reject(new Error('campaign is not open')), 9n).catch(
      (caught: unknown) => caught,
    )

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'routing', operation: 'claim', appId: 9n })
    expect(warn).toHaveBeenCalledOnce()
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
