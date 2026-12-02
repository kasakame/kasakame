import { afterEach, describe, expect, it, vi } from 'vitest'
import { testSdkLogger } from '../../test/utils/logging.js'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('testSdkLogger', () => {
  it.each(['', 'silent'] as const)('is silent for %s', (level) => {
    vi.stubEnv('KASAKAME_TEST_LOG', level)
    expect(testSdkLogger()).toBeUndefined()
  })

  it.each(['info', 'warn', 'error', 'debug'] as const)('builds a logger for %s', (level) => {
    vi.stubEnv('KASAKAME_TEST_LOG', level)
    expect(testSdkLogger()).toBeDefined()
  })

  it('rejects an unknown level', () => {
    vi.stubEnv('KASAKAME_TEST_LOG', 'verbose')
    expect(() => testSdkLogger()).toThrow('KASAKAME_TEST_LOG=verbose must be silent, info, warn, error, or debug')
  })

  it('prints only the selected levels', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubEnv('KASAKAME_TEST_LOG', 'warn')
    const logger = testSdkLogger()

    logger?.debug('debug.event')
    logger?.info('info.event')
    logger?.warn('warn.event', { round: '8' })
    logger?.error('error.event')

    expect(error).toHaveBeenCalledWith('[sdk:warn] warn.event', { round: '8' })
    expect(error).toHaveBeenCalledWith('[sdk:error] error.event', '')
    expect(error).not.toHaveBeenCalledWith('[sdk:debug] debug.event', '')
    expect(error).not.toHaveBeenCalledWith('[sdk:info] info.event', '')
  })
})
