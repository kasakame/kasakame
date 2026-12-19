import ipaddr from 'ipaddr.js'
import type { DatabaseConfig } from './db.ts'
import { integerEnv, requiredEnv } from './env.ts'

const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 3001
const MIN_PORT = 1
const MAX_PORT = 65_535
const DEFAULT_LOG_LEVEL: LogLevel = 'info'
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const
const GENESIS_HASH_BYTES = 32
const MIN_SECRET_BYTES = 32
const DEFAULT_DB_POOL_MAX = 10
const MIN_DB_POOL_MAX = 1
const MAX_DB_POOL_MAX = 100

type LogLevel = (typeof LOG_LEVELS)[number]
type TrustProxy = false | string[]

interface BackendConfig extends DatabaseConfig {
  host: string
  port: number
  logLevel: LogLevel
  trustProxy: TrustProxy
  appDomain: string
  appUri: string
  genesisHash: Uint8Array | undefined
  sessionSecret: Uint8Array
  pinataJwt: string
}

/**
 * Whether one proxy entry is a dotted-quad IPv4 address, an IPv6 address, or a valid CIDR.
 *
 * @param entry Proxy address or CIDR.
 * @returns True for a valid proxy entry.
 */
function isValidProxyEntry(entry: string): boolean {
  const slash = entry.indexOf('/')
  const address = slash === -1 ? entry : entry.slice(0, slash)
  if (slash !== -1 && !ipaddr.isValidCIDR(entry)) return false
  return address.includes(':') ? ipaddr.IPv6.isValid(address) : ipaddr.IPv4.isValidFourPartDecimal(address)
}

/**
 * Parse the trusted reverse proxies from `TRUST_PROXY`; off by default.
 *
 * @param value Comma-separated proxy addresses or CIDRs.
 * @returns The proxy list, or false when unset.
 */
function parseTrustProxy(value: string | undefined): TrustProxy {
  if (value === undefined || value.trim() === '') return false
  const trimmed = value.trim()
  if (/^\d+$/u.test(trimmed)) {
    throw new Error('TRUST_PROXY must list proxy addresses/CIDRs; a hop count cannot validate the proxy')
  }
  const entries = trimmed
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  for (const entry of entries) {
    if (!isValidProxyEntry(entry)) {
      throw new Error(`TRUST_PROXY must list proxy addresses/CIDRs; invalid entry: ${entry}`)
    }
  }
  return entries.length === 0 ? false : entries
}

/**
 * Parse an optional base64 32-byte genesis hash.
 *
 * @param value Raw `GENESIS_HASH` value.
 * @returns The hash bytes, or undefined when unset.
 */
function parseGenesisHash(value: string | undefined): Uint8Array | undefined {
  if (value === undefined || value === '') return undefined
  const trimmed = value.trim()
  const bytes = Buffer.from(trimmed, 'base64')
  if (bytes.length !== GENESIS_HASH_BYTES || bytes.toString('base64') !== trimmed) {
    throw new Error('GENESIS_HASH must be a base64-encoded 32-byte hash')
  }
  return bytes
}

/**
 * Read and validate the session secret used to sign JWTs.
 *
 * @param env Environment source.
 * @returns The secret bytes.
 */
function parseSessionSecret(env: NodeJS.ProcessEnv): Uint8Array {
  const secret = requiredEnv('SESSION_SECRET', env)
  if (Buffer.byteLength(secret, 'utf8') < MIN_SECRET_BYTES) {
    throw new Error('SESSION_SECRET must be at least 32 bytes (generate one with: openssl rand -hex 32)')
  }
  return new TextEncoder().encode(secret)
}

/**
 * Parse and validate the `LOG_LEVEL` value.
 *
 * @param value Raw `LOG_LEVEL` value.
 * @returns A Pino log level.
 */
function parseLogLevel(value: string | undefined): LogLevel {
  if (value === undefined || value.trim() === '') return DEFAULT_LOG_LEVEL
  const normalized = value.trim().toLowerCase()
  const level = LOG_LEVELS.find((candidate) => candidate === normalized)
  if (level === undefined) {
    throw new Error(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}`)
  }
  return level
}

/**
 * Read and validate the database connection settings.
 *
 * @param env Environment source.
 * @returns The validated database settings.
 */
function loadDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const databaseUrl = requiredEnv('DATABASE_URL', env)
  let url: URL
  try {
    url = new URL(databaseUrl)
  } catch {
    throw new Error('DATABASE_URL must be a valid URL')
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must be a postgres URL')
  }
  return {
    databaseUrl,
    dbPoolMax: integerEnv('DB_POOL_MAX', DEFAULT_DB_POOL_MAX, MIN_DB_POOL_MAX, MAX_DB_POOL_MAX, env),
  }
}

/**
 * Parse every backend environment setting once into a typed configuration.
 *
 * @param env Environment source.
 * @returns The validated backend configuration.
 */
function loadConfig(env: NodeJS.ProcessEnv = process.env): BackendConfig {
  const configuredHost = env.HOST?.trim()
  return {
    host: configuredHost === undefined || configuredHost === '' ? DEFAULT_HOST : configuredHost,
    port: integerEnv('PORT', DEFAULT_PORT, MIN_PORT, MAX_PORT, env),
    logLevel: parseLogLevel(env.LOG_LEVEL),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    ...loadDatabaseConfig(env),
    appDomain: requiredEnv('APP_DOMAIN', env),
    appUri: requiredEnv('APP_URI', env),
    genesisHash: parseGenesisHash(env.GENESIS_HASH),
    sessionSecret: parseSessionSecret(env),
    pinataJwt: requiredEnv('PINATA_JWT', env),
  }
}

export { loadConfig, loadDatabaseConfig, parseTrustProxy }
export type { BackendConfig }
