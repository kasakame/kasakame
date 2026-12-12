/**
 * Narrow an unknown value to a plain record, rejecting null, arrays, and primitives.
 *
 * @param value Value to check.
 * @returns True for non-null, non-array objects.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
