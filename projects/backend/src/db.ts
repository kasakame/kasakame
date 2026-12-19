import { Pool } from 'pg'

const CONNECTION_TIMEOUT_MS = 5_000
const STATEMENT_TIMEOUT_MS = 10_000
// Client fallback sits above the server timeout so normal statement cancellations win.
const QUERY_TIMEOUT_MS = 15_000

interface DatabaseConfig {
  databaseUrl: string
  dbPoolMax: number
}

const closings = new WeakMap<Pool, Promise<void>>()

/**
 * Create the Postgres pool from validated configuration.
 *
 * @param config Database connection settings.
 * @returns A new connection pool.
 */
function createPool(config: DatabaseConfig): Pool {
  return new Pool({
    connectionString: config.databaseUrl,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
    max: config.dbPoolMax,
  })
}

/**
 * Drain a pool once, sharing the same promise across repeated close requests.
 *
 * @param pool Pool to drain.
 * @returns A promise that settles when the pool ends.
 */
function closePool(pool: Pool): Promise<void> {
  const existing = closings.get(pool)
  if (existing !== undefined) return existing
  const closing = pool.end()
  closings.set(pool, closing)
  return closing
}

export { closePool, createPool }
export type { DatabaseConfig }
