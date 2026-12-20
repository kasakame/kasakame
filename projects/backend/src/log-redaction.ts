import { isRecord } from './record.ts'

const LOG_REDACTED = '[Redacted]'
const EMAIL_PATTERN = /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}.-]+\.[\p{L}\p{N}-]+/gu

/**
 * Redact email addresses embedded in a log string.
 *
 * @param value Log string value.
 * @returns The redacted string.
 */
function redactString(value: string): string {
  return value.replaceAll(EMAIL_PATTERN, LOG_REDACTED)
}

/**
 * Whether a structured log key names an email or token field, ignoring case and separators.
 *
 * @param key Log field name.
 * @returns True for sensitive field names.
 */
function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replaceAll('_', '').replaceAll('-', '')
  return normalized.includes('email') || normalized.includes('token')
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
 * @returns The redacted JSON line, or the email-redacted line when it is not valid JSON.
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

/** Pino options that redact cookies at the path level and emails/tokens from every emitted line. */
export const LOG_OPTIONS = {
  redact: ['req.headers.cookie'],
  hooks: { streamWrite: redactLogLine },
}
