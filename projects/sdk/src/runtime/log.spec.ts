import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { submitWithClassification } from '../transactions/errors.js'
import { readWithClassification } from '../transactions/read.js'
import { createLevelLogger, sdkLogger, setSdkLogger } from './log.js'
import { SdkError } from './sdk-error.js'
import { loggerMock, resetLoggerMock, throwingLoggerMock } from './test-fixtures.js'

beforeEach(resetLoggerMock)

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

  it('forwards to the configured logger', () => {
    setSdkLogger(loggerMock)

    sdkLogger().info('event', { a: 1 })

    expect(loggerMock.info).toHaveBeenCalledWith('event', { a: 1 })
  })
})

describe('setSdkLogger', () => {
  it('guards every level so a throwing sink cannot propagate', () => {
    const { logger, debug, info, warn, error } = throwingLoggerMock()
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
    const { logger, warn } = throwingLoggerMock()
    setSdkLogger(logger)

    const failure = await readWithClassification({ operation: 'listCampaigns' }, () =>
      Promise.reject(new Error('campaign is not open')),
    ).catch((caught: unknown) => caught)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'routing', operation: 'listCampaigns' })
    expect(warn).toHaveBeenCalledOnce()
  })

  it('keeps a classified write failure when the sink throws', async () => {
    const { logger, warn } = throwingLoggerMock()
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
    const logger = createLevelLogger('warn', loggerMock)

    logger.debug('event', { a: 1 })
    logger.info('event', { a: 1 })
    logger.warn('event', { a: 1 })
    logger.error('event', { a: 1 })

    expect(loggerMock.debug).not.toHaveBeenCalled()
    expect(loggerMock.info).not.toHaveBeenCalled()
    expect(loggerMock.warn).toHaveBeenCalledWith('event', { a: 1 })
    expect(loggerMock.error).toHaveBeenCalledWith('event', { a: 1 })
  })

  it('passes every level at debug', () => {
    const logger = createLevelLogger('debug', loggerMock)

    logger.debug('event')
    logger.info('event')
    logger.warn('event')
    logger.error('event')

    expect(loggerMock.debug).toHaveBeenCalledOnce()
    expect(loggerMock.info).toHaveBeenCalledOnce()
    expect(loggerMock.warn).toHaveBeenCalledOnce()
    expect(loggerMock.error).toHaveBeenCalledOnce()
  })

  it('prints only errors at the error level', () => {
    const logger = createLevelLogger('error', loggerMock)

    logger.warn('event')
    logger.error('event')

    expect(loggerMock.warn).not.toHaveBeenCalled()
    expect(loggerMock.error).toHaveBeenCalledOnce()
  })
})
