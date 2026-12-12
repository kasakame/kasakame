/**
 * Parse a positive integer argument.
 *
 * @param value The raw argument.
 * @returns The parsed integer, or null when invalid.
 */
export function parsePositiveInteger(value: string): number | null {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}
