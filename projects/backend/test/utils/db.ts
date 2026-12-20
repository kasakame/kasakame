import { Pool } from 'pg'
import { testDatabaseUrl } from './server.ts'

const TABLES = [
  'notification_contacts',
  'profiles',
  'settings',
  'auth_nonces',
  'sessions',
  'upload_quotas',
  'upload_global_quotas',
  'uploaded_cids',
  'blocked_addresses',
  'takedown_cids',
  'hidden_campaigns',
  'campaign_reports',
]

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
  for (const table of TABLES) {
    await current.query(`DELETE FROM ${table}`)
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
