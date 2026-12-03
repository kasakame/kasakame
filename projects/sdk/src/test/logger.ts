import type { Mock } from 'vitest'
import { vi } from 'vitest'
import type { SdkLogger } from '../runtime/log.js'

/** Shared SDK logger mock used by the runtime, campaign, claim-tree, and transaction specs. */
export const loggerMock = {
  debug: vi.fn<SdkLogger['debug']>(),
  info: vi.fn<SdkLogger['info']>(),
  warn: vi.fn<SdkLogger['warn']>(),
  error: vi.fn<SdkLogger['error']>(),
}

/** The runtime log module mock for `vi.mock('../runtime/log.js', ...)`. */
export const runtimeLogModule = { sdkLogger: () => loggerMock }

/** Clear the shared logger calls between tests. */
export function resetLoggerMock(): void {
  loggerMock.debug.mockClear()
  loggerMock.info.mockClear()
  loggerMock.warn.mockClear()
  loggerMock.error.mockClear()
}

/**
 * A logger whose every method throws, plus its spies.
 *
 * @returns The logger and its method spies.
 */
export function throwingLoggerMock(): {
  logger: SdkLogger
  debug: Mock<SdkLogger['debug']>
  info: Mock<SdkLogger['info']>
  warn: Mock<SdkLogger['warn']>
  error: Mock<SdkLogger['error']>
} {
  const fail = (): never => {
    throw new Error('sink failed')
  }
  const debug = vi.fn<SdkLogger['debug']>(fail)
  const info = vi.fn<SdkLogger['info']>(fail)
  const warn = vi.fn<SdkLogger['warn']>(fail)
  const error = vi.fn<SdkLogger['error']>(fail)
  return { logger: { debug, info, warn, error }, debug, info, warn, error }
}
