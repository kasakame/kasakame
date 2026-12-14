import type { SdkLogger, SdkLogLevel } from '@kasakame/sdk'
import { classifyError, createLevelLogger } from '@kasakame/sdk'

const DEV_LOGGER: SdkLogger = {
  debug: (event, context) => {
    console.debug(`[kasakame:${event}]`, context)
  },
  info: (event, context) => {
    console.info(`[kasakame:${event}]`, context)
  },
  warn: (event, context) => {
    console.warn(`[kasakame:${event}]`, context)
  },
  error: (event, context) => {
    console.error(`[kasakame:${event}]`, context)
  },
}

const NOOP_LOGGER: SdkLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
}

/** Development-only structured logger injected into the SDK; production keeps it silent. */
export const frontendSdkLogger: SdkLogger = import.meta.env.DEV ? createLevelLogger(configuredLevel(), DEV_LOGGER) : NOOP_LOGGER

/** Frontend action logger; host actions are not SDK events, so this keeps the free-form context. */
interface HostLogger {
  error: (event: string, context?: Readonly<Record<string, unknown>>) => void
}

const DEV_HOST_LOGGER: HostLogger = {
  error: (event, context) => {
    console.error(`[kasakame:${event}]`, context)
  },
}

const NOOP_HOST_LOGGER: HostLogger = { error: () => undefined }

const frontendHostLogger: HostLogger = import.meta.env.DEV ? DEV_HOST_LOGGER : NOOP_HOST_LOGGER

function configuredLevel(): SdkLogLevel {
  const value = import.meta.env.VITE_LOG_LEVEL
  if (value === 'debug' || value === 'info' || value === 'warn' || value === 'error') return value
  return 'debug'
}

/**
 * Log an action failure for debugging; console output never leaves the browser, so addresses and error details are safe to include.
 *
 * @param action The action that failed (pledge, create, claim, ...).
 * @param error The caught failure.
 */
export function logError(action: string, error: unknown): void {
  frontendHostLogger.error(action, { error })
}

/**
 * Log a read failure with its classified SDK type and code.
 *
 * @param action The read that failed (`browse-load`, `browse-pledge`, ...).
 * @param error The caught failure.
 * @param appId Campaign application id, when known.
 */
export function logReadError(action: string, error: unknown, appId?: bigint): void {
  const classified = classifyError(error)
  frontendHostLogger.error(action, {
    ...(appId === undefined ? {} : { appId: appId.toString() }),
    type: classified.type,
    ...(classified.code === undefined ? {} : { code: classified.code }),
    message: classified.message,
    error,
  })
}
