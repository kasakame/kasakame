// Verify every Postgres migration can run up, down, and up again against a throwaway database.
import { runner } from 'node-pg-migrate'
import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { Client } from 'pg'
import type { MigrationRunnerConfig } from '../src/db.ts'
import { migrationRunnerConfig, withDatabase } from '../src/db.ts'
import { loadDatabaseConfig } from '../src/startup.ts'

const ADMIN_DATABASE = 'postgres'
const MIGRATION_DATABASE = `kasakame_migration_check_${randomUUID().slice(0, 8)}`
const MIGRATION_EXTENSION = '.cjs'

/**
 * List the migration names represented by files in the migrations directory.
 *
 * @param config Runner configuration carrying the migrations directory.
 * @returns Sorted migration names without extensions.
 */
async function expectedMigrationNames(config: MigrationRunnerConfig): Promise<string[]> {
  const files = await readdir(config.dir)
  return files
    .filter((file) => file.endsWith(MIGRATION_EXTENSION))
    .map((file) => file.slice(0, file.length - MIGRATION_EXTENSION.length))
    .sort()
}

/**
 * Compare applied or reverted migration names against the migration files.
 *
 * @param actual Migration names returned by node-pg-migrate.
 * @param expected Sorted migration names from disk.
 * @param message Failure message.
 */
function assertMigrationSet(actual: string[], expected: string[], message: string): void {
  if ([...actual].sort().join('\n') !== expected.join('\n')) throw new Error(message)
}

/**
 * Apply every pending migration and return their names.
 *
 * @param config Runner configuration.
 * @returns Applied migration names.
 */
async function runUp(config: MigrationRunnerConfig): Promise<string[]> {
  const applied = await runner({ ...config, direction: 'up' })
  return applied.map((migration) => migration.name)
}

/**
 * Roll back every applied migration and return their names.
 *
 * @param config Runner configuration.
 * @returns Reverted migration names.
 */
async function runDown(config: MigrationRunnerConfig): Promise<string[]> {
  const reverted = await runner({ ...config, direction: 'down', count: Number.POSITIVE_INFINITY })
  return reverted.map((migration) => migration.name)
}

/**
 * Read the number of rows in the migration history table.
 *
 * @param client Connected client for the throwaway database.
 * @param migrationsTable Migration history table name.
 * @returns Applied migration count.
 */
async function migrationCount(client: Client, migrationsTable: string): Promise<number> {
  const { rows } = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM "${migrationsTable}"`)
  const [row] = rows
  if (row === undefined) throw new Error('could not read migration history')
  return row.count
}

/**
 * List public application tables outside the migration history table.
 *
 * @param client Connected client for the throwaway database.
 * @param config Runner configuration carrying schema and history table names.
 * @returns Sorted table names.
 */
async function applicationTables(client: Client, config: MigrationRunnerConfig): Promise<string[]> {
  const { rows } = await client.query<{ tablename: string }>(
    'SELECT tablename FROM pg_tables WHERE schemaname = $1 AND tablename <> $2 ORDER BY tablename',
    [config.schema, config.migrationsTable],
  )
  return rows.map((row) => row.tablename)
}

const databaseConfig = loadDatabaseConfig()
const adminUrl = withDatabase(databaseConfig.databaseUrl, ADMIN_DATABASE)
const migrationUrl = withDatabase(databaseConfig.databaseUrl, MIGRATION_DATABASE)
const runnerConfig = migrationRunnerConfig(migrationUrl)
let admin: Client | undefined
let adminConnected = false
let checkClient: Client | undefined
let failed = false
try {
  admin = new Client({ connectionString: adminUrl })
  await admin.connect()
  adminConnected = true
  await admin.query(`CREATE DATABASE "${MIGRATION_DATABASE}"`)
  checkClient = new Client({ connectionString: migrationUrl })
  await checkClient.connect()

  const expected = await expectedMigrationNames(runnerConfig)
  if (expected.length === 0) throw new Error(`no migrations found in ${runnerConfig.dir}`)

  const applied = await runUp(runnerConfig)
  assertMigrationSet(applied, expected, 'initial up did not apply every migration file')
  if ((await migrationCount(checkClient, runnerConfig.migrationsTable)) !== expected.length) {
    throw new Error('migration history does not match initial up')
  }
  const tablesAfterUp = await applicationTables(checkClient, runnerConfig)
  if (tablesAfterUp.length === 0) throw new Error('initial migrations created no tables')

  const reverted = await runDown(runnerConfig)
  assertMigrationSet(reverted, expected, 'down did not revert every migration')
  if ((await migrationCount(checkClient, runnerConfig.migrationsTable)) !== 0) {
    throw new Error('migration history is not empty after rollback')
  }
  const tablesAfterDown = await applicationTables(checkClient, runnerConfig)
  if (tablesAfterDown.length > 0) throw new Error(`rollback left tables: ${tablesAfterDown.join(', ')}`)

  const reapplied = await runUp(runnerConfig)
  assertMigrationSet(reapplied, expected, 'second up did not apply every migration')
  if ((await migrationCount(checkClient, runnerConfig.migrationsTable)) !== expected.length) {
    throw new Error('migration history does not match second up')
  }
  const tablesAfterReapply = await applicationTables(checkClient, runnerConfig)
  if (tablesAfterReapply.join('\n') !== tablesAfterUp.join('\n')) throw new Error('second up created a different table set')

  const rerun = await runUp(runnerConfig)
  if (rerun.length !== 0) throw new Error(`no-op up applied ${String(rerun.length)} migrations`)
  if ((await migrationCount(checkClient, runnerConfig.migrationsTable)) !== expected.length) {
    throw new Error('no-op up changed migration history')
  }

  console.log(`migration round-trip passed: ${String(expected.length)} migrations, rerun up was a no-op`)
} catch (error) {
  failed = true
  console.error(error instanceof Error ? error.message : String(error))
} finally {
  if (checkClient !== undefined) await checkClient.end().catch(() => undefined)
  if (admin !== undefined) {
    if (adminConnected) {
      try {
        await admin.query(`DROP DATABASE IF EXISTS "${MIGRATION_DATABASE}" WITH (FORCE)`)
      } catch (dropError) {
        failed = true
        console.error(dropError instanceof Error ? dropError.message : String(dropError))
      }
    }
    await admin.end().catch(() => undefined)
  }
}
process.exitCode = failed ? 1 : 0
