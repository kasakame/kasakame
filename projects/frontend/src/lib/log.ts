import type { SdkLogger, SdkLogLevel } from '@kasakame/sdk'
import { classifyError, createLevelLogger } from '@kasakame/sdk'

/** Frontend action logger; host actions are not SDK events, so this keeps the free-form context. */
interface HostLogger {
  debug: (event: string, context?: Readonly<Record<string, unknown>>) => void
  info: (event: string, context?: Readonly<Record<string, unknown>>) => void
  warn: (event: string, context?: Readonly<Record<string, unknown>>) => void
  error: (event: string, context?: Readonly<Record<string, unknown>>) => void
}

const LEVEL_RANK: Readonly<Record<SdkLogLevel, number>> = { debug: 0, info: 1, warn: 2, error: 3 }

const noop = () => undefined

const NOOP_SINK: HostLogger = { debug: noop, info: noop, warn: noop, error: noop }

const CONSOLE_SINK: HostLogger = {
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

const NOOP_LOGGER: SdkLogger = NOOP_SINK
const CONSOLE_LOGGER: SdkLogger = CONSOLE_SINK

function configuredLevel(): SdkLogLevel | null {
  const value = import.meta.env.VITE_LOG_LEVEL
  if (value === 'debug' || value === 'info' || value === 'warn' || value === 'error') return value
  return import.meta.env.DEV ? 'debug' : null
}

function hostLoggerAt(level: SdkLogLevel | null): HostLogger {
  if (level === null) return NOOP_SINK
  const threshold = LEVEL_RANK[level]
  return {
    debug: threshold <= LEVEL_RANK.debug ? CONSOLE_SINK.debug : NOOP_SINK.debug,
    info: threshold <= LEVEL_RANK.info ? CONSOLE_SINK.info : NOOP_SINK.info,
    warn: threshold <= LEVEL_RANK.warn ? CONSOLE_SINK.warn : NOOP_SINK.warn,
    error: CONSOLE_SINK.error,
  }
}

const activeLevel = configuredLevel()
const frontendHostLogger = hostLoggerAt(activeLevel)

/** Structured logger injected into the SDK; enabled in development or when VITE_LOG_LEVEL is set explicitly. */
export const frontendSdkLogger: SdkLogger = activeLevel === null ? NOOP_LOGGER : createLevelLogger(activeLevel, CONSOLE_LOGGER)

if (activeLevel !== null) frontendHostLogger[activeLevel]('logging.enabled', { level: activeLevel })

/**
 * Log an action failure for debugging; console output never leaves the browser, so addresses and error details are safe to include.
 *
 * @param action The action that failed (pledge, create, claim, ...).
 * @param error The caught failure.
 * @param context Extra fields merged beside the error.
 */
export function logError(action: string, error: unknown, context?: Readonly<Record<string, unknown>>): void {
  frontendHostLogger.error(action, { ...context, error })
}

/**
 * Log a debug-level action failure; uses the debug console channel.
 *
 * @param action The action that failed (connect, session-prewarm, ...).
 * @param error The caught failure.
 * @param context Extra fields merged beside the error.
 */
export function logDebug(action: string, error: unknown, context?: Readonly<Record<string, unknown>>): void {
  frontendHostLogger.debug(action, { ...context, error })
}

/**
 * Log a warning-level action failure on the warn channel.
 *
 * @param action The action that failed (pending-registration-parse, ...).
 * @param error The caught failure.
 * @param context Extra fields merged beside the error.
 */
export function logWarn(action: string, error: unknown, context?: Readonly<Record<string, unknown>>): void {
  frontendHostLogger.warn(action, { ...context, error })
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
