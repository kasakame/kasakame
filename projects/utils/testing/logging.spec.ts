import { Config } from '@algorandfoundation/algokit-utils'
import { consoleLogger, infoConsoleLogger, nullLogger } from '@algorandfoundation/algokit-utils/types/logging'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { configureTestLogging } from './logging.js'

const configure = vi.spyOn(Config, 'configure').mockImplementation(() => undefined)

afterEach(() => {
  vi.unstubAllEnvs()
  configure.mockClear()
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

  it('uses the debug logger', () => {
    vi.stubEnv('KASAKAME_TEST_LOG', 'debug')
    configureTestLogging()
    expect(configure).toHaveBeenCalledWith({ logger: consoleLogger })
  })

  it('rejects an unknown level', () => {
    vi.stubEnv('KASAKAME_TEST_LOG', 'verbose')
    expect(() => {
      configureTestLogging()
    }).toThrow('KASAKAME_TEST_LOG=verbose must be silent, info, or debug')
  })
})
