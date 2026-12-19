const PLACEHOLDER_VALUES = new Set(['change-me', 'changeme', 'replace-me', 'secret', 'test-secret', 'your-secret-here'])

/**
 * Read a required environment value, rejecting blanks and template placeholders.
 *
 * @param name Environment variable name.
 * @returns The trimmed value.
 */
function requiredEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set (see .env.template)`)
  }
  if (PLACEHOLDER_VALUES.has(value.toLowerCase())) {
    throw new Error(`${name} is a placeholder (see .env.template)`)
  }
  return value
}

/**
 * Read an optional integer environment value within inclusive bounds.
 *
 * @param name Environment variable name.
 * @param fallback Default used when the variable is unset.
 * @param min Minimum allowed value.
 * @param max Maximum allowed value.
 * @returns The validated integer.
 */
function integerEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]
  if (raw === undefined) return fallback
  const trimmed = raw.trim()
  const message = `${name} must be an integer between ${String(min)} and ${String(max)}`
  if (!/^\d+$/u.test(trimmed)) {
    throw new Error(message)
  }
  const value = Number(trimmed)
  if (value < min || value > max) {
    throw new Error(message)
  }
  return value
}

export { integerEnv, requiredEnv }
