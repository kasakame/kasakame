import { fileURLToPath } from 'node:url'
import type { PoolClient } from 'pg'
import { Pool } from 'pg'

const CONNECTION_TIMEOUT_MS = 5_000
const STATEMENT_TIMEOUT_MS = 10_000
// Client fallback sits above the server timeout so normal statement cancellations win.
const QUERY_TIMEOUT_MS = 15_000
const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))
const PUBLIC_SCHEMA = 'public'
const MIGRATIONS_TABLE = 'pgmigrations'
const DATABASE_NAME_PATTERN = /^\w+$/u

interface DatabaseConfig {
  databaseUrl: string
  dbPoolMax: number
}

interface MigrationRunnerConfig {
  databaseUrl: string
  dir: string
  schema: string
  migrationsTable: string
  verbose: boolean
  singleTransaction: boolean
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

/**
 * Swap the database name in a Postgres URL while preserving credentials, host, port, and query parameters.
 *
 * @param url Full Postgres connection URL.
 * @param databaseName Database name to use.
 * @returns The rewritten URL.
 */
function withDatabase(url: string, databaseName: string): string {
  if (!DATABASE_NAME_PATTERN.test(databaseName)) throw new Error(`invalid database name: ${databaseName}`)
  const parsed = new URL(url)
  parsed.pathname = `/${databaseName}`
  return parsed.toString()
}

/**
 * Build the shared node-pg-migrate runner options for one database.
 *
 * @param databaseUrl Postgres connection URL.
 * @returns Runner options without direction.
 */
function migrationRunnerConfig(databaseUrl: string): MigrationRunnerConfig {
  return {
    databaseUrl,
    dir: MIGRATIONS_DIR,
    schema: PUBLIC_SCHEMA,
    migrationsTable: MIGRATIONS_TABLE,
    verbose: false,
    singleTransaction: true,
  }
}

/**
 * Run a callback inside one Postgres transaction, rolling back on failure and discarding the client if rollback fails.
 *
 * @param pool Postgres pool.
 * @param run Transactional work using the checked-out client.
 * @returns The callback's return value.
 */
async function withTransaction<T>(pool: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  const rollback = async (): Promise<boolean> => {
    try {
      await client.query('ROLLBACK')
      return true
    } catch {
      // Discard the broken client rather than returning an open transaction to the pool.
      return false
    }
  }
  let healthy = true
  try {
    await client.query('BEGIN')
    const result = await run(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    healthy = await rollback()
    throw error
  } finally {
    if (healthy) client.release()
    else client.release(true)
  }
}

export { closePool, createPool, migrationRunnerConfig, withDatabase, withTransaction }
export type { DatabaseConfig, MigrationRunnerConfig }
