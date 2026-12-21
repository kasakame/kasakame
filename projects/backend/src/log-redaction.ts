import pino from 'pino'
import { isRecord } from './record.ts'
import type { LogLevel } from './startup.ts'

const LOG_REDACTED = '[Redacted]'
const EMAIL_PATTERN = /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}.-]+\.[\p{L}\p{N}-]+/gu
const SENSITIVE_KEY_PATTERN = /email|token|cookie|secret|password|authorization|jwt/iu
// Matches sensitive key-value pairs embedded in log messages and URLs, including nested, quoted, and Bearer values.
// eslint-disable-next-line security/detect-non-literal-regexp -- constructed from SENSITIVE_KEY_PATTERN.source so the key vocabulary stays single-sourced.
const SENSITIVE_ASSIGNMENT_PATTERN = new RegExp(
  `(["']?)([\\w-]*(?:${SENSITIVE_KEY_PATTERN.source})[\\w-]*)\\1(\\s*[=:]\\s*)(?:"[^"]*"|'[^']*'|bearer\\s+[^\\s"',;&]+|[^\\s&,;]+)`,
  'giu',
)
const BEARER_TOKEN_PATTERN = /\b(Bearer\s+)(?:"[^"]*"|'[^']*'|[^\s"',;&]+)/giu
const SESSION_COOKIE_PATTERN = /\b((?:__Host-|__Secure-)?session=)(?:"[^"]*"|'[^']*'|[^\s"',;&]+)/giu

/**
 * Redact email addresses, sensitive key-value assignments, bearer tokens, and session cookies embedded in a log string.
 *
 * @param value Log string value.
 * @returns The redacted string.
 */
function redactString(value: string): string {
  return value
    .replaceAll(SENSITIVE_ASSIGNMENT_PATTERN, `$1$2$1$3${LOG_REDACTED}`)
    .replaceAll(BEARER_TOKEN_PATTERN, `$1${LOG_REDACTED}`)
    .replaceAll(SESSION_COOKIE_PATTERN, `$1${LOG_REDACTED}`)
    .replaceAll(EMAIL_PATTERN, LOG_REDACTED)
}

/**
 * Whether a structured log key names a sensitive field, ignoring case and separators.
 *
 * @param key Log field name.
 * @returns True for sensitive field names.
 */
function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key)
}

/**
 * Redact nested sensitive fields from a parsed log value.
 *
 * @param value Parsed JSON log value.
 * @returns A redacted clone safe for serialization.
 */
function redactLogValue(value: unknown): unknown {
  if (typeof value === 'string') return redactString(value)
  if (Array.isArray(value)) return value.map((item) => redactLogValue(item))
  if (!isRecord(value)) return value
  const result: Record<string, unknown> = { __proto__: null }
  for (const [key, nested] of Object.entries(value)) {
    result[key] = isSensitiveKey(key) ? LOG_REDACTED : redactLogValue(nested)
  }
  return result
}

/**
 * Redact sensitive fields, credentials, and email addresses from a stringified Pino JSON log line, preserving its line ending.
 *
 * @param line Stringified Pino log line.
 * @returns The redacted JSON line, or the redacted line when it is not valid JSON.
 */
export function redactLogLine(line: string): string {
  const newline = /\r?\n$/u.exec(line)?.[0] ?? ''
  const body = line.slice(0, line.length - newline.length)
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return redactString(line)
  }
  return `${JSON.stringify(redactLogValue(parsed))}${newline}`
}

const LOG_OPTIONS = {
  redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
  hooks: { streamWrite: redactLogLine },
}

/**
 * Create a Pino logger that redacts sensitive headers and fields from all emitted lines, including child bindings.
 *
 * @param level Pino log level.
 * @param stream Optional destination stream.
 * @returns The configured Pino logger.
 */
function createLogger(level: LogLevel, stream?: pino.DestinationStream): pino.Logger {
  return pino({ level, ...LOG_OPTIONS }, stream)
}

export { createLogger }
