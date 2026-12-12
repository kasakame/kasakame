import { isRecord } from '../utils/isRecord'

/**
 * Fail with `message` when a value captured by a test callback is missing.
 *
 * @param value The captured value.
 * @param message Failure message.
 * @returns The defined value.
 */
export function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message)
  return value
}

/**
 * Treat a parsed JSON value as a record, failing with `message` otherwise.
 *
 * @param value The parsed value.
 * @param message Failure message.
 * @returns The value as a record.
 */
export function record(value: unknown, message: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(message)
  return value
}
