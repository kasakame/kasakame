/**
 * Narrow an unknown value to a string-keyed record.
 *
 * @param value Value to check.
 * @returns True for non-null objects.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
