import { appDomain, appUri, assertGenesisHash, assertSessionSecret } from './auth/config.ts'
import { pool } from './db.ts'
import { integerEnv } from './env.ts'
import { pinataJwt } from './uploads/pinata.ts'

const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 3001
const MIN_PORT = 1
const MAX_PORT = 65_535

interface ListenOptions {
  host: string
  port: number
}

/**
 * Resolve the listen host and port from `HOST` and validated `PORT`.
 *
 * @returns Host and port for Fastify.
 */
function listenOptions(): ListenOptions {
  const configuredHost = process.env.HOST?.trim()
  return {
    host: configuredHost === undefined || configuredHost === '' ? DEFAULT_HOST : configuredHost,
    port: integerEnv('PORT', DEFAULT_PORT, MIN_PORT, MAX_PORT),
  }
}

/**
 * Validate every required setting before the server listens.
 */
function assertStartupConfig(): void {
  assertSessionSecret()
  assertGenesisHash()
  appDomain()
  appUri()
  listenOptions()
  pool()
  pinataJwt()
}

export { assertStartupConfig, listenOptions }
