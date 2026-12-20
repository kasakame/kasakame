import { Pool } from 'pg'
import { testDatabaseUrl } from './server.ts'

let pool: Pool | undefined

/**
 * Shared Postgres pool connected to the migrated integration test database.
 *
 * @returns The test pool.
 */
function testPool(): Pool {
  pool ??= new Pool({ connectionString: testDatabaseUrl() })
  return pool
}

/**
 * Clear every mutable test table between integration tests.
 */
async function resetTestDatabase(): Promise<void> {
  const current = testPool()
  const { rows } = await current.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'pgmigrations'",
  )
  for (const { tablename } of rows) {
    await current.query(`DELETE FROM "${tablename}"`)
  }
}

/**
 * Close the shared integration test pool.
 */
async function closeTestPool(): Promise<void> {
  const current = pool
  pool = undefined
  if (current !== undefined) await current.end()
}

export { closeTestPool, resetTestDatabase, testPool }
