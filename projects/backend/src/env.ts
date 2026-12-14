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

export { requiredEnv }
