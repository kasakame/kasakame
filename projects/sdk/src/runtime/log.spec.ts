import { describe, expect, it } from 'vitest'
import { read } from '../chain/reads.js'
import { SdkError } from '../errors.js'
import { EVENTS } from '../events.js'
import { OPERATIONS } from '../operations.js'
import { loggerMock, throwingLoggerMock } from '../test/logger.js'
import { submit } from '../transactions/submit.js'
import { createLevelLogger, getSdkLogger, logAt, logEvent, setSdkLogger } from './log.js'

const debugEvent = EVENTS.campaignRead.name
const infoEvent = EVENTS.sdkConfigured.name
const warnEvent = EVENTS.campaignCreateFailed.name
const errorEvent = EVENTS.campaignReadFailed.name

describe('getSdkLogger', () => {
  it('defaults to a no-op logger', () => {
    const logger = getSdkLogger()

    expect(() => {
      logger.debug(debugEvent)
      logger.info(infoEvent)
      logger.warn(warnEvent)
      logger.error(errorEvent)
    }).not.toThrow()
  })

  it('forwards to the configured logger', () => {
    setSdkLogger(loggerMock)

    getSdkLogger().info(infoEvent, { a: 1 })

    expect(loggerMock.info).toHaveBeenCalledWith(infoEvent, { a: 1 })
  })
})

describe('setSdkLogger', () => {
  it('guards every level so a throwing sink cannot propagate', () => {
    const { logger, debug, info, warn, error } = throwingLoggerMock()
    setSdkLogger(logger)

    const active = getSdkLogger()
    expect(() => {
      active.debug(debugEvent)
      active.info(infoEvent)
      active.warn(warnEvent)
      active.error(errorEvent)
    }).not.toThrow()

    expect(debug).toHaveBeenCalledOnce()
    expect(info).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledOnce()
    expect(error).toHaveBeenCalledOnce()
  })

  it('keeps a classified read failure when the sink throws', async () => {
    const { logger, warn } = throwingLoggerMock()
    setSdkLogger(logger)

    const failure = await read({ operation: OPERATIONS.listCampaigns }, () => Promise.reject(new Error('campaign is not open'))).catch(
      (caught: unknown) => caught,
    )

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'contract', operation: 'listCampaigns' })
    expect(warn).toHaveBeenCalledOnce()
  })

  it('keeps a classified write failure when the sink throws', async () => {
    const { logger, warn } = throwingLoggerMock()
    setSdkLogger(logger)

    const failure = await submit(OPERATIONS.claim, () => Promise.reject(new Error('campaign is not open')), 9n).catch(
      (caught: unknown) => caught,
    )

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ type: 'contract', operation: 'claim', appId: 9n })
    expect(warn).toHaveBeenCalledOnce()
  })
})

describe('logAt and logEvent', () => {
  it('uses the catalog level for logEvent', () => {
    setSdkLogger(loggerMock)

    logEvent(EVENTS.campaignRead, { a: 1 })

    expect(loggerMock.debug).toHaveBeenCalledWith(debugEvent, { a: 1 })
  })

  it('uses the explicit level for logAt', () => {
    setSdkLogger(loggerMock)

    logAt('warn', EVENTS.campaignRead, { a: 1 })

    expect(loggerMock.warn).toHaveBeenCalledWith(debugEvent, { a: 1 })
    expect(loggerMock.debug).not.toHaveBeenCalled()
  })
})

describe('createLevelLogger', () => {
  it('drops events below the minimum level', () => {
    const logger = createLevelLogger('warn', loggerMock)

    logger.debug(debugEvent, { a: 1 })
    logger.info(infoEvent, { a: 1 })
    logger.warn(warnEvent, { a: 1 })
    logger.error(errorEvent, { a: 1 })

    expect(loggerMock.debug).not.toHaveBeenCalled()
    expect(loggerMock.info).not.toHaveBeenCalled()
    expect(loggerMock.warn).toHaveBeenCalledWith(warnEvent, { a: 1 })
    expect(loggerMock.error).toHaveBeenCalledWith(errorEvent, { a: 1 })
  })

  it('passes every level at debug', () => {
    const logger = createLevelLogger('debug', loggerMock)

    logger.debug(debugEvent)
    logger.info(infoEvent)
    logger.warn(warnEvent)
    logger.error(errorEvent)

    expect(loggerMock.debug).toHaveBeenCalledOnce()
    expect(loggerMock.info).toHaveBeenCalledOnce()
    expect(loggerMock.warn).toHaveBeenCalledOnce()
    expect(loggerMock.error).toHaveBeenCalledOnce()
  })

  it('prints only errors at the error level', () => {
    const logger = createLevelLogger('error', loggerMock)

    logger.warn(warnEvent)
    logger.error(errorEvent)

    expect(loggerMock.warn).not.toHaveBeenCalled()
    expect(loggerMock.error).toHaveBeenCalledOnce()
  })
})
