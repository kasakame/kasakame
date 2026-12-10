import type { SdkLogLevel, SdkLogger } from '@kasakame/sdk'

const LOG_LEVELS: readonly SdkLogLevel[] = ['debug', 'info', 'warn', 'error']

let cliLogLevel: SdkLogLevel | undefined

function normalizeError(error: Error, seen: Set<unknown>): Record<string, unknown> {
  const fields: Record<string, unknown> = { name: error.name, message: error.message }
  if (error.cause !== undefined) fields.cause = toLogValue(error.cause, seen)
  return fields
}

function toLogValue(value: unknown, seen: Set<unknown>): unknown {
  if (typeof value === 'bigint') return value.toString()
  if (typeof value !== 'object' || value === null) return value
  if (seen.has(value)) return '[Circular]'
  seen.add(value)
  try {
    if (value instanceof Error) return normalizeError(value, seen)
    if (Array.isArray(value)) return value.map((item) => toLogValue(item, seen))
    const normalized: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      normalized[key] = toLogValue(entry, seen)
    }
    return normalized
  } finally {
    seen.delete(value)
  }
}

/**
 * Serialize structured log context safely, handling bigints, Errors, and circular references.
 *
 * @param context Structured log context.
 * @returns A JSON string.
 */
export function serializeLogContext(context: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(toLogValue(context, new Set()))
}

function writeLine(
  prefix: 'cli' | 'sdk',
  level: SdkLogLevel,
  event: string,
  context: Readonly<Record<string, unknown>> | undefined,
  sink: (line: string) => void,
): void {
  try {
    const suffix = context === undefined ? '' : ` ${serializeLogContext(context)}`
    sink(`[${prefix}:${level}] ${event}${suffix}`)
    // eslint-disable-next-line no-restricted-syntax -- logging is best-effort and must not change command results.
  } catch {
    // Logging is best-effort and must never change the command result.
  }
}

function defaultSink(line: string): void {
  console.error(line)
}

/**
 * Build an SDK logger that formats context safely and swallows sink or serialization failures.
 *
 * @param sink Line writer; defaults to `console.error`.
 * @returns An `SdkLogger` whose methods never throw.
 */
export function createSdkLogWriter(sink: (line: string) => void = defaultSink): SdkLogger {
  const emit = (level: SdkLogLevel) => (event: string, context?: Readonly<Record<string, unknown>>) => {
    writeLine('sdk', level, event, context, sink)
  }
  return {
    debug: emit('debug'),
    info: emit('info'),
    warn: emit('warn'),
    error: emit('error'),
  }
}

/**
 * Set the active minimum level for CLI diagnostic logs; omit to disable.
 *
 * @param level Minimum log level, or undefined to silence CLI logs.
 */
export function setCliLogLevel(level?: SdkLogLevel): void {
  cliLogLevel = level
}

/**
 * Write a structured CLI diagnostic event to stderr when the active level permits it.
 *
 * @param level Severity of the event.
 * @param event Stable event name.
 * @param context Optional structured context.
 */
export function logCli(level: SdkLogLevel, event: string, context?: Readonly<Record<string, unknown>>): void {
  if (cliLogLevel === undefined || LOG_LEVELS.indexOf(level) < LOG_LEVELS.indexOf(cliLogLevel)) return
  writeLine('cli', level, event, context, defaultSink)
}
