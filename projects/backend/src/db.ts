import { Pool } from 'pg'
import { integerEnv } from './env.ts'

const CONNECTION_TIMEOUT_MS = 5_000
const STATEMENT_TIMEOUT_MS = 10_000
// Client fallback sits above the server timeout so normal statement cancellations win.
const QUERY_TIMEOUT_MS = 15_000
const DEFAULT_POOL_MAX = 10
const MIN_POOL_MAX = 1
const MAX_POOL_MAX = 100
const POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:'])

let shared: Pool | undefined

/**
 * Read and validate `DATABASE_URL`.
 *
 * @returns The trimmed Postgres connection string.
 */
function databaseUrl(): string {
  const value = process.env.DATABASE_URL?.trim()
  if (value === undefined || value === '') {
    throw new Error('DATABASE_URL is not set (copy .env.template to .env)')
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('DATABASE_URL must be a valid URL')
  }
  if (!POSTGRES_PROTOCOLS.has(url.protocol)) {
    throw new Error('DATABASE_URL must be a postgres URL')
  }
  return value
}

/**
 * Process-wide Postgres pool, configured from `DATABASE_URL` and `DB_POOL_MAX`.
 *
 * @returns The shared connection pool.
 */
function pool(): Pool {
  if (shared === undefined) {
    shared = new Pool({
      connectionString: databaseUrl(),
      connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
      statement_timeout: STATEMENT_TIMEOUT_MS,
      query_timeout: QUERY_TIMEOUT_MS,
      max: integerEnv('DB_POOL_MAX', DEFAULT_POOL_MAX, MIN_POOL_MAX, MAX_POOL_MAX),
    })
    // An idle client error must be observed or Node exits; stderr avoids importing the app logger.
    shared.on('error', (error) => {
      process.stderr.write(`postgres pool error: ${error.message}\n`)
    })
  }
  return shared
}

/**
 * Drain the shared pool so the process can exit after Fastify closes.
 */
async function closePool(): Promise<void> {
  const closing = shared
  try {
    await closing?.end()
  } finally {
    // eslint-disable-next-line require-atomic-updates -- shutdown is single-flight; keeping the pool set until it ends avoids reopening it.
    shared = undefined
  }
}

export { closePool, pool }
