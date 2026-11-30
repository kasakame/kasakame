const MIN_SECRET_BYTES = 32
const PLACEHOLDER_SECRETS = new Set(['change-me', 'changeme', 'replace-me', 'secret', 'test-secret', 'your-secret-here'])

/**
 * Deployment domain wallets hash into the ARC-60 authenticator data.
 *
 * @returns The configured `APP_DOMAIN`.
 */
function appDomain(): string {
  const domain = process.env.APP_DOMAIN
  if (!domain) {
    throw new Error('APP_DOMAIN is not set (see .env.template)')
  }
  return domain
}

/**
 * Deployment URI the SIWA request must carry.
 *
 * @returns The configured `APP_URI`.
 */
function appUri(): string {
  const uri = process.env.APP_URI
  if (!uri) {
    throw new Error('APP_URI is not set (see .env.template)')
  }
  return uri
}

/**
 * Read and validate the session secret used to sign JWTs.
 *
 * @returns The secret bytes.
 */
function sessionSecret(): Uint8Array {
  const secret = process.env.SESSION_SECRET
  if (!secret) {
    throw new Error('SESSION_SECRET is not set (see .env.template)')
  }
  if (PLACEHOLDER_SECRETS.has(secret.trim().toLowerCase())) {
    throw new Error('SESSION_SECRET is a placeholder (generate one with: openssl rand -hex 32)')
  }
  if (Buffer.byteLength(secret, 'utf8') < MIN_SECRET_BYTES) {
    throw new Error('SESSION_SECRET must be at least 32 bytes (generate one with: openssl rand -hex 32)')
  }
  return new TextEncoder().encode(secret)
}

/**
 * Fail fast on a missing, placeholder, or short session secret.
 */
function assertSessionSecret(): void {
  sessionSecret()
}

export { appDomain, appUri, assertSessionSecret, sessionSecret }
