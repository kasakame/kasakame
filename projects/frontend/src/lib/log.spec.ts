import { SdkError } from '@kasakame/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { frontendSdkLogger, logDebug, logError, logReadError, logWarn } from './log'

/* eslint-disable testing-library/no-debugging-utils -- logger tests call debug on purpose. */

describe('logError', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('logs the context and the error through the development logger', () => {
    const consoleMock = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failure = new Error('boom')
    logError('pledge', failure)
    expect(consoleMock).toHaveBeenCalledWith('[kasakame:pledge]', { error: failure })
  })

  it('merges extra context beside the error', () => {
    const consoleMock = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failure = new Error('boom')
    logError('connect', failure, { walletId: 'defly' })
    expect(consoleMock).toHaveBeenCalledWith('[kasakame:connect]', { walletId: 'defly', error: failure })
  })

  it('stays silent in a production build', async () => {
    vi.resetModules()
    vi.stubEnv('DEV', false)
    const consoleMock = vi.spyOn(console, 'error').mockImplementation(() => {})
    const production = await import('./log')
    production.logError('pledge', new Error('boom'))
    expect(consoleMock).not.toHaveBeenCalled()
  })
})

describe('logDebug', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('logs the context and error through the development debug channel', () => {
    const consoleMock = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const failure = new Error('dismissed')
    logDebug('connect', failure, { walletId: 'pera' })
    expect(consoleMock).toHaveBeenCalledWith('[kasakame:connect]', { walletId: 'pera', error: failure })
  })

  it('stays silent in a production build', async () => {
    vi.resetModules()
    vi.stubEnv('DEV', false)
    const consoleMock = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const production = await import('./log')
    production.logDebug('connect', new Error('dismissed'))
    expect(consoleMock).not.toHaveBeenCalled()
  })
})

describe('logWarn', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('logs the context and error through the development warn channel', () => {
    const consoleMock = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failure = new Error('blocked')
    logWarn('pending-registration-save', failure)
    expect(consoleMock).toHaveBeenCalledWith('[kasakame:pending-registration-save]', { error: failure })
  })

  it('stays silent in a production build', async () => {
    vi.resetModules()
    vi.stubEnv('DEV', false)
    const consoleMock = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const production = await import('./log')
    production.logWarn('pending-registration-save', new Error('blocked'))
    expect(consoleMock).not.toHaveBeenCalled()
  })
})

describe('logReadError', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('logs the action, app id, and classified type and code', () => {
    const consoleMock = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new SdkError('lookup', 'not indexed', { code: 'campaign-not-indexed' })
    logReadError('browse-pledge', error, 42n)

    expect(consoleMock).toHaveBeenCalledWith('[kasakame:browse-pledge]', {
      appId: '42',
      type: 'lookup',
      code: 'campaign-not-indexed',
      message: 'not indexed',
      error,
    })
  })

  it('omits the app id and code when absent', () => {
    const consoleMock = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new Error('offline')
    logReadError('browse-load', error)

    expect(consoleMock).toHaveBeenCalledWith('[kasakame:browse-load]', { type: 'unknown', message: 'offline', error })
  })

  it('stays silent in a production build', async () => {
    vi.resetModules()
    vi.stubEnv('DEV', false)
    const consoleMock = vi.spyOn(console, 'error').mockImplementation(() => {})
    const production = await import('./log')
    production.logReadError('browse-load', new Error('offline'))
    expect(consoleMock).not.toHaveBeenCalled()
  })
})

describe('frontendSdkLogger', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('writes every level to the matching console channel', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    frontendSdkLogger.debug('campaign.read', { a: 1 })
    frontendSdkLogger.info('campaign.read', { a: 1 })
    frontendSdkLogger.warn('campaign.read', { a: 1 })
    frontendSdkLogger.error('campaign.read', { a: 1 })

    expect(debug).toHaveBeenCalledWith('[kasakame:campaign.read]', { a: 1 })
    expect(info).toHaveBeenCalledWith('[kasakame:campaign.read]', { a: 1 })
    expect(warn).toHaveBeenCalledWith('[kasakame:campaign.read]', { a: 1 })
    expect(error).toHaveBeenCalledWith('[kasakame:campaign.read]', { a: 1 })
  })

  it('defaults development builds to debug', async () => {
    vi.resetModules()
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})

    const development = await import('./log')
    development.frontendSdkLogger.debug('campaign.read')

    expect(debug).toHaveBeenCalledWith('[kasakame:logging.enabled]', { level: 'debug' })
    expect(debug).toHaveBeenCalledWith('[kasakame:campaign.read]', undefined)
  })

  it('honors VITE_LOG_LEVEL in development', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_LOG_LEVEL', 'warn')
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const development = await import('./log')
    development.frontendSdkLogger.debug('campaign.read')
    development.frontendSdkLogger.info('campaign.read')
    development.frontendSdkLogger.warn('campaign.read')

    expect(debug).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith('[kasakame:logging.enabled]', { level: 'warn' })
    expect(warn).toHaveBeenCalledWith('[kasakame:campaign.read]', undefined)
  })

  it('honors an explicit production level for SDK and host logs', async () => {
    vi.resetModules()
    vi.stubEnv('DEV', false)
    vi.stubEnv('VITE_LOG_LEVEL', 'warn')
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    const production = await import('./log')
    production.frontendSdkLogger.debug('campaign.read')
    production.frontendSdkLogger.info('campaign.read')
    production.frontendSdkLogger.warn('campaign.read')
    production.frontendSdkLogger.error('campaign.read')
    const failure = new Error('boom')
    production.logDebug('host', failure)
    production.logWarn('host', failure)
    production.logError('host', failure)

    expect(debug).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith('[kasakame:logging.enabled]', { level: 'warn' })
    expect(warn).toHaveBeenCalledWith('[kasakame:campaign.read]', undefined)
    expect(warn).toHaveBeenCalledWith('[kasakame:host]', { error: failure })
    expect(error).toHaveBeenCalledWith('[kasakame:campaign.read]', undefined)
    expect(error).toHaveBeenCalledWith('[kasakame:host]', { error: failure })
  })

  it('honors an explicit production info level', async () => {
    vi.resetModules()
    vi.stubEnv('DEV', false)
    vi.stubEnv('VITE_LOG_LEVEL', 'info')
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})

    const production = await import('./log')
    production.frontendSdkLogger.debug('campaign.read')
    production.frontendSdkLogger.info('campaign.read')

    expect(debug).not.toHaveBeenCalled()
    expect(info).toHaveBeenCalledWith('[kasakame:logging.enabled]', { level: 'info' })
    expect(info).toHaveBeenCalledWith('[kasakame:campaign.read]', undefined)
  })

  it('stays silent in production when VITE_LOG_LEVEL is not a valid level', async () => {
    vi.resetModules()
    vi.stubEnv('DEV', false)
    vi.stubEnv('VITE_LOG_LEVEL', 'trace')
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    const production = await import('./log')
    production.frontendSdkLogger.debug('campaign.read')
    production.logError('host', new Error('boom'))

    expect(debug).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('filters warnings below an explicit production error level', async () => {
    vi.resetModules()
    vi.stubEnv('DEV', false)
    vi.stubEnv('VITE_LOG_LEVEL', 'error')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    const production = await import('./log')
    production.frontendSdkLogger.warn('campaign.read')
    production.logWarn('host', new Error('boom'))
    production.frontendSdkLogger.error('campaign.read')

    expect(warn).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith('[kasakame:logging.enabled]', { level: 'error' })
    expect(error).toHaveBeenCalledWith('[kasakame:campaign.read]', undefined)
  })

  it('defaults an unknown VITE_LOG_LEVEL to debug', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_LOG_LEVEL', 'trace')
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})

    const development = await import('./log')
    development.frontendSdkLogger.debug('campaign.read')

    expect(debug).toHaveBeenCalledWith('[kasakame:campaign.read]', undefined)
  })

  it('stays silent in a production build', async () => {
    vi.resetModules()
    vi.stubEnv('DEV', false)
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    const production = await import('./log')
    production.frontendSdkLogger.debug('campaign.read')
    production.frontendSdkLogger.info('campaign.read')
    production.frontendSdkLogger.warn('campaign.read')
    production.frontendSdkLogger.error('campaign.read')

    expect(debug).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })
})
