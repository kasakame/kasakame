import pino from 'pino'
import { isRecord } from './record.ts'

const LOG_REDACTED = '[Redacted]'
const EMAIL_PATTERN = /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}.-]+\.[\p{L}\p{N}-]+/gu
const SENSITIVE_KEY_PATTERN = /email|token|password|secret|authorization|cookie|nonce|session/iu
// Matches key-value pairs embedded in log messages and URLs, including quoted values.
const SENSITIVE_ASSIGNMENT_PATTERN =
  /\b([\w-]*(?:email|token|password|secret|authorization|cookie|nonce|session)[\w-]*)(\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s&,;]+)/giu
const BEARER_PATTERN = /\bBearer\s+[\w.~+/=-]+/giu
// Known opaque security values: 32-byte base64url session tokens plus 16/32-byte hex nonces and hashes.
const TOKEN_VALUE_PATTERN = /(?<![\w-])(?:[0-9a-f]{64}|[\w-]{43}|[0-9a-f]{32})(?![\w-])/giu

/**
 * Redact email addresses, sensitive assignments, and known token values embedded in a log string.
 *
 * @param value Log string value.
 * @returns The redacted string.
 */
function redactString(value: string): string {
  return value
    .replaceAll(BEARER_PATTERN, `Bearer ${LOG_REDACTED}`)
    .replaceAll(SENSITIVE_ASSIGNMENT_PATTERN, `$1$2${LOG_REDACTED}`)
    .replaceAll(EMAIL_PATTERN, LOG_REDACTED)
    .replaceAll(TOKEN_VALUE_PATTERN, LOG_REDACTED)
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
 * Redact nested email and verification-token fields from a parsed log value.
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
 * Redact email and verification-token fields from a stringified Pino JSON log line, preserving its line ending.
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
  redact: ['req.headers.cookie'],
  hooks: { streamWrite: redactLogLine },
}

/**
 * Create a Pino logger that redacts email and token data from all emitted lines, including child bindings.
 *
 * @param level Pino log level.
 * @param stream Optional destination stream.
 * @returns The configured Pino logger.
 */
function createLogger(level: string, stream?: pino.DestinationStream): pino.Logger {
  return pino({ level, ...LOG_OPTIONS }, stream)
}

export { createLogger }
