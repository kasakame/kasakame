import { afterEach, describe, expect, it, vi } from 'vitest'
import { frontendSdkLogger, logError } from './log'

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

  it('stays silent in a production build', async () => {
    vi.resetModules()
    vi.stubEnv('DEV', false)
    const consoleMock = vi.spyOn(console, 'error').mockImplementation(() => {})
    const production = await import('./log')
    production.logError('pledge', new Error('boom'))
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
    expect(warn).toHaveBeenCalledWith('[kasakame:campaign.read]', undefined)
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
