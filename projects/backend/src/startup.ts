import ipaddr from 'ipaddr.js'
import { isValidCampaignAppId } from './campaign-id.ts'
import type { DatabaseConfig } from './db.ts'
import { integerEnv, requiredEnv } from './env.ts'

const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 3001
const MIN_PORT = 1
const MAX_PORT = 65_535
const DEFAULT_LOG_LEVEL: LogLevel = 'info'
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const
const GENESIS_HASH_BYTES = 32
const EMAIL_ENCRYPTION_KEY_BYTES = 32
const DEFAULT_DB_POOL_MAX = 10
const MIN_DB_POOL_MAX = 1
const MAX_DB_POOL_MAX = 100
const MIN_WATCHER_DB_POOL_MAX = 2
const HTTP_PROTOCOLS = new Set(['http:', 'https:'])
const DEFAULT_PINATA_API_URL = 'https://api.pinata.cloud'
const DEFAULT_IPFS_GATEWAY = 'https://green-cooperative-koi-991.mypinata.cloud/ipfs/'
const DEFAULT_WATCHER_POLL_INTERVAL_MS = 60_000
const MIN_WATCHER_POLL_INTERVAL_MS = 100
const MAX_WATCHER_POLL_INTERVAL_MS = 300_000
const DEFAULT_CATALOG_STALENESS_THRESHOLD_MS = 300_000
const MIN_CATALOG_STALENESS_THRESHOLD_MS = 1_000
const MAX_CATALOG_STALENESS_THRESHOLD_MS = 86_400_000

type LogLevel = (typeof LOG_LEVELS)[number]
type TrustProxy = false | string[]

/** HTTP endpoint settings for the watcher's algod or indexer client. */
interface WatcherEndpointConfig {
  server: string
  port: string
  token?: string
}

/** Catalog watcher settings; absent when `WATCHER_ENABLED` is not true. */
interface WatcherConfig {
  pollIntervalMs: number
  algod: WatcherEndpointConfig
  indexer: WatcherEndpointConfig
  registryAppId: bigint
  vaultAppId: bigint
}

/** HTTP endpoint host and port reported in the startup summary. */
interface WatcherEndpointSummary {
  host: string
  port: number
}

/** Non-secret watcher state reported in the startup summary. */
type WatcherSummary =
  | { enabled: false }
  | {
      enabled: true
      pollIntervalMs: number
      registryAppId: string
      vaultAppId: string
      algod: WatcherEndpointSummary
      indexer: WatcherEndpointSummary
    }

/** Non-secret runtime configuration logged once on startup. */
interface StartupSummary {
  host: string
  port: number
  logLevel: LogLevel
  dbPoolMax: number
  watcher: WatcherSummary
}

interface BackendConfig extends DatabaseConfig {
  host: string
  port: number
  logLevel: LogLevel
  trustProxy: TrustProxy
  appDomain: string
  appUri: string
  genesisHash: Uint8Array | undefined
  emailEncryptionKey: Uint8Array
  pinataJwt: string
  pinataApiUrl: string
  ipfsGateway: string
  catalogStalenessThresholdMs: number
  watcher: WatcherConfig | undefined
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
 * Parse a canonical base64 value with an exact byte length.
 *
 * @param name Environment variable name for error messages.
 * @param value Trimmed environment value.
 * @param expectedBytes Required decoded byte length.
 * @param label Human-readable value kind.
 * @returns The decoded bytes.
 */
function parseBase64Env(name: string, value: string, expectedBytes: number, label: string): Buffer {
  const bytes = Buffer.from(value, 'base64')
  if (bytes.length !== expectedBytes || bytes.toString('base64') !== value) {
    throw new Error(`${name} must be a base64-encoded ${String(expectedBytes)}-byte ${label}`)
  }
  return bytes
}

/**
 * Parse an optional base64 32-byte genesis hash.
 *
 * @param value Raw `GENESIS_HASH` value.
 * @returns The hash bytes, or undefined when unset.
 */
function parseGenesisHash(value: string | undefined): Uint8Array | undefined {
  if (value === undefined || value === '') return undefined
  return parseBase64Env('GENESIS_HASH', value.trim(), GENESIS_HASH_BYTES, 'hash')
}

/**
 * Parse and validate the base64 32-byte email encryption key.
 *
 * @param env Environment source.
 * @returns The key bytes.
 */
function parseEmailEncryptionKey(env: NodeJS.ProcessEnv): Uint8Array {
  return parseBase64Env('EMAIL_ENCRYPTION_KEY', requiredEnv('EMAIL_ENCRYPTION_KEY', env), EMAIL_ENCRYPTION_KEY_BYTES, 'key')
}

/**
 * Parse and validate an http(s) URL without query string or fragment.
 *
 * @param name Environment variable name for error messages.
 * @param value Trimmed URL string.
 * @returns The parsed URL.
 */
function parseHttpUrl(name: string, value: string): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${name} must be a valid http(s) URL`)
  }
  if (!HTTP_PROTOCOLS.has(url.protocol) || value.includes('?') || value.includes('#')) {
    throw new Error(`${name} must be a valid http(s) URL`)
  }
  return url
}

/**
 * Parse and validate the required `APP_URI` setting.
 *
 * @param env Environment source.
 * @returns The validated `APP_URI` value.
 */
function parseAppUri(env: NodeJS.ProcessEnv): string {
  const value = requiredEnv('APP_URI', env)
  parseHttpUrl('APP_URI', value)
  return value
}

/**
 * Parse an optional Pinata API base URL, defaulting to the public API.
 *
 * @param value Raw `PINATA_API_URL` value.
 * @returns Normalized base URL without a trailing slash.
 */
function parsePinataApiUrl(value: string | undefined): string {
  if (value === undefined || value.trim() === '') return DEFAULT_PINATA_API_URL
  return parseHttpUrl('PINATA_API_URL', value.trim()).toString().replace(/\/+$/u, '')
}

/**
 * Parse an optional IPFS gateway root, defaulting to the Pinata gateway.
 *
 * @param value Raw `IPFS_GATEWAY` value.
 * @returns Normalized gateway root ending in one slash.
 */
function parseIpfsGateway(value: string | undefined): string {
  if (value === undefined || value.trim() === '') return DEFAULT_IPFS_GATEWAY
  return `${parseHttpUrl('IPFS_GATEWAY', value.trim()).toString().replace(/\/+$/u, '')}/`
}

function parseWatcherEnabled(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase()
  if (normalized === undefined || normalized === '') return false
  if (normalized === 'true') return true
  if (normalized === 'false') return false
  throw new Error('WATCHER_ENABLED must be true or false')
}

function optionalPortEnv(name: string, env: NodeJS.ProcessEnv): string | undefined {
  const raw = env[name]
  if (raw === undefined || raw.trim() === '') return undefined
  // Blank is handled above, so integerEnv validates the non-blank value.
  return String(integerEnv(name, MIN_PORT, MIN_PORT, MAX_PORT, env))
}

/**
 * Resolve the effective port for an HTTP endpoint: explicit config, URL port, or protocol default.
 *
 * @param server Parsed endpoint URL.
 * @param configuredPort Explicit port from the environment, when set.
 * @returns The port string.
 */
function resolveEndpointPort(server: URL, configuredPort: string | undefined): string {
  if (configuredPort !== undefined) return configuredPort
  if (server.port !== '') return server.port
  return server.protocol === 'https:' ? '443' : '80'
}

function parseWatcherEndpoint(prefix: 'ALGOD' | 'INDEXER', env: NodeJS.ProcessEnv): WatcherEndpointConfig {
  const serverUrl = parseHttpUrl(`${prefix}_SERVER`, requiredEnv(`${prefix}_SERVER`, env))
  const server = serverUrl.toString().replace(/\/+$/u, '')
  const port = resolveEndpointPort(serverUrl, optionalPortEnv(`${prefix}_PORT`, env))
  const token = env[`${prefix}_TOKEN`]?.trim()
  return {
    server,
    port,
    ...(token === undefined || token === '' ? {} : { token }),
  }
}

function parseAppIdEnv(name: string, env: NodeJS.ProcessEnv): bigint {
  const value = requiredEnv(name, env)
  if (!isValidCampaignAppId(value)) throw new Error(`${name} must be a positive uint64 app id`)
  return BigInt(value)
}

function loadWatcherConfig(env: NodeJS.ProcessEnv): WatcherConfig | undefined {
  if (!parseWatcherEnabled(env.WATCHER_ENABLED)) return undefined
  return {
    pollIntervalMs: integerEnv(
      'WATCHER_POLL_INTERVAL_MS',
      DEFAULT_WATCHER_POLL_INTERVAL_MS,
      MIN_WATCHER_POLL_INTERVAL_MS,
      MAX_WATCHER_POLL_INTERVAL_MS,
      env,
    ),
    algod: parseWatcherEndpoint('ALGOD', env),
    indexer: parseWatcherEndpoint('INDEXER', env),
    registryAppId: parseAppIdEnv('REGISTRY_APP_ID', env),
    vaultAppId: parseAppIdEnv('VAULT_APP_ID', env),
  }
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

function summarizeEndpoint(endpoint: WatcherEndpointConfig): WatcherEndpointSummary {
  return { host: new URL(endpoint.server).hostname, port: Number(endpoint.port) }
}

/**
 * Build the non-secret runtime summary logged once on startup.
 *
 * @param config Validated backend configuration.
 * @returns Startup fields without credentials, tokens, or keys.
 */
function buildStartupSummary(config: BackendConfig): StartupSummary {
  const { watcher } = config
  return {
    host: config.host,
    port: config.port,
    logLevel: config.logLevel,
    dbPoolMax: config.dbPoolMax,
    watcher:
      watcher === undefined
        ? { enabled: false }
        : {
            enabled: true,
            pollIntervalMs: watcher.pollIntervalMs,
            registryAppId: watcher.registryAppId.toString(),
            vaultAppId: watcher.vaultAppId.toString(),
            algod: summarizeEndpoint(watcher.algod),
            indexer: summarizeEndpoint(watcher.indexer),
          },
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
  const database = loadDatabaseConfig(env)
  const watcher = loadWatcherConfig(env)
  if (watcher !== undefined && database.dbPoolMax < MIN_WATCHER_DB_POOL_MAX) {
    throw new Error(`DB_POOL_MAX must be at least ${String(MIN_WATCHER_DB_POOL_MAX)} when WATCHER_ENABLED=true`)
  }
  return {
    host: configuredHost === undefined || configuredHost === '' ? DEFAULT_HOST : configuredHost,
    port: integerEnv('PORT', DEFAULT_PORT, MIN_PORT, MAX_PORT, env),
    logLevel: parseLogLevel(env.LOG_LEVEL),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    ...database,
    appDomain: requiredEnv('APP_DOMAIN', env),
    appUri: parseAppUri(env),
    genesisHash: parseGenesisHash(env.GENESIS_HASH),
    emailEncryptionKey: parseEmailEncryptionKey(env),
    pinataJwt: requiredEnv('PINATA_JWT', env),
    pinataApiUrl: parsePinataApiUrl(env.PINATA_API_URL),
    ipfsGateway: watcher === undefined ? DEFAULT_IPFS_GATEWAY : parseIpfsGateway(env.IPFS_GATEWAY),
    catalogStalenessThresholdMs: integerEnv(
      'CATALOG_STALENESS_THRESHOLD_MS',
      DEFAULT_CATALOG_STALENESS_THRESHOLD_MS,
      MIN_CATALOG_STALENESS_THRESHOLD_MS,
      MAX_CATALOG_STALENESS_THRESHOLD_MS,
      env,
    ),
    watcher,
  }
}

export {
  buildStartupSummary,
  DEFAULT_CATALOG_STALENESS_THRESHOLD_MS,
  DEFAULT_WATCHER_POLL_INTERVAL_MS,
  loadConfig,
  loadDatabaseConfig,
  parseIpfsGateway,
  parsePinataApiUrl,
  parseTrustProxy,
}
export type { BackendConfig, LogLevel, StartupSummary, WatcherConfig, WatcherEndpointConfig, WatcherEndpointSummary, WatcherSummary }
