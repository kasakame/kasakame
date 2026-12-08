import type { FixedEventSpec, SdkEventName } from '../events.js'

/** Structured SDK logger; every method takes a stable event name and JSON-friendly context. */
export interface SdkLogger {
  /** Detailed diagnostics for routing and recovery decisions. */
  debug: (event: SdkEventName, context?: Readonly<Record<string, unknown>>) => void
  /** Notable successful steps. */
  info: (event: SdkEventName, context?: Readonly<Record<string, unknown>>) => void
  /** Recoverable failures, such as an indexer wait timeout. */
  warn: (event: SdkEventName, context?: Readonly<Record<string, unknown>>) => void
  /** Failures the caller will also see. */
  error: (event: SdkEventName, context?: Readonly<Record<string, unknown>>) => void
}

/** Minimum severity a logger prints; `debug` is the most verbose. */
export type SdkLogLevel = 'debug' | 'info' | 'warn' | 'error'

const LEVEL_RANK: Readonly<Record<SdkLogLevel, number>> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
}

const NOOP_LOGGER: SdkLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
}

let activeLogger: SdkLogger | undefined

/**
 * Wrap a logger so a throwing sink cannot propagate.
 *
 * @param logger The configured sink.
 * @returns A logger that swallows sink failures.
 */
function createGuardedLogger(logger: SdkLogger): SdkLogger {
  const call = (level: SdkLogLevel) => (event: SdkEventName, context?: Readonly<Record<string, unknown>>) => {
    try {
      logger[level](event, context)
      // eslint-disable-next-line no-restricted-syntax -- logging is best-effort and must not change behavior.
    } catch {
      // Logging is best-effort and must never change chain behavior.
    }
  }
  return {
    debug: call('debug'),
    info: call('info'),
    warn: call('warn'),
    error: call('error'),
  }
}

/**
 * Install the structured logger; omitted resets to the no-op logger. Each method is guarded so a throwing sink cannot change chain behavior.
 *
 * @param logger The logger from `configureSdk`, if any.
 */
export function setSdkLogger(logger?: SdkLogger): void {
  activeLogger = logger === undefined ? undefined : createGuardedLogger(logger)
}

/**
 * The active structured logger, or the no-op logger by default.
 *
 * @returns The logger for an SDK event.
 */
export function getSdkLogger(): SdkLogger {
  return activeLogger ?? NOOP_LOGGER
}

/**
 * Wrap a logger so events below `minLevel` are dropped.
 *
 * @param minLevel The least severe level to print.
 * @param sink The logger that formats and writes the events.
 * @returns A filtered logger for `configureSdk`.
 */
export function createLevelLogger(minLevel: SdkLogLevel, sink: SdkLogger): SdkLogger {
  const enabled = (level: SdkLogLevel): boolean => LEVEL_RANK[level] >= LEVEL_RANK[minLevel]
  return {
    debug: (event, context) => {
      if (enabled('debug')) sink.debug(event, context)
    },
    info: (event, context) => {
      if (enabled('info')) sink.info(event, context)
    },
    warn: (event, context) => {
      if (enabled('warn')) sink.warn(event, context)
    },
    error: (event, context) => {
      sink.error(event, context)
    },
  }
}

interface NamedEvent {
  name: SdkEventName
}

/**
 * Log an event at an explicit level.
 *
 * @param level The level to log at.
 * @param event The event whose name to log.
 * @param context Optional JSON-friendly context.
 */
export function logAt(level: SdkLogLevel, event: NamedEvent, context?: Readonly<Record<string, unknown>>): void {
  getSdkLogger()[level](event.name, context)
}

/**
 * Log an event at its catalog level.
 *
 * @param event The fixed-level event.
 * @param context Optional JSON-friendly context.
 */
export function logEvent<Name extends SdkEventName>(event: FixedEventSpec<Name>, context?: Readonly<Record<string, unknown>>): void {
  logAt(event.level, event, context)
}
