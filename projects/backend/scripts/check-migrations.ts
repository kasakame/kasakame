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
 * Assert the migration history row count matches expectation.
 *
 * @param client Connected client for the throwaway database.
 * @param migrationsTable Migration history table name.
 * @param expected Expected applied migration count.
 * @param message Failure message.
 */
async function assertMigrationCount(client: Client, migrationsTable: string, expected: number, message: string): Promise<void> {
  if ((await migrationCount(client, migrationsTable)) !== expected) throw new Error(message)
}

/**
 * List user schema objects outside the migration history table and its owned objects.
 *
 * @param client Connected client for the throwaway database.
 * @param config Runner configuration carrying schema and history table names.
 * @returns Sorted object descriptors.
 */
async function applicationObjects(client: Client, config: MigrationRunnerConfig): Promise<string[]> {
  const historyPattern = `${config.migrationsTable}%`
  const schemas = await client.query<{ name: string }>(
    `SELECT nspname AS name
     FROM pg_namespace
     WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema' AND nspname <> $1 AND nspname <> 'public'
     ORDER BY nspname`,
    [config.schema],
  )
  const relations = await client.query<{ schema: string; name: string; kind: string }>(
    `SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
       AND NOT (n.nspname = $1 AND c.relname LIKE $2)
     ORDER BY n.nspname, c.relname`,
    [config.schema, historyPattern],
  )
  const types = await client.query<{ schema: string; name: string; kind: string }>(
    `SELECT n.nspname AS schema, t.typname AS name, t.typtype AS kind
     FROM pg_type t
     JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
       AND t.typrelid = 0 AND t.typtype IN ('e', 'd', 'c', 'r', 'm')
       AND NOT (n.nspname = $1 AND t.typname LIKE $2)
     ORDER BY n.nspname, t.typname`,
    [config.schema, historyPattern],
  )
  const routines = await client.query<{ schema: string; name: string }>(
    `SELECT n.nspname AS schema, p.proname AS name
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
       AND NOT (n.nspname = $1 AND p.proname LIKE $2)
     ORDER BY n.nspname, p.proname`,
    [config.schema, historyPattern],
  )
  return [
    ...schemas.rows.map((row) => `schema:${row.name}`),
    ...relations.rows.map((row) => `${row.schema}.${row.kind}:${row.name}`),
    ...types.rows.map((row) => `${row.schema}.${row.kind}:${row.name}`),
    ...routines.rows.map((row) => `${row.schema}.routine:${row.name}`),
  ].sort()
}

let admin: Client | undefined
let adminConnected = false
let databaseCreated = false
let checkClient: Client | undefined
let failed = false
try {
  const databaseConfig = loadDatabaseConfig()
  const adminUrl = withDatabase(databaseConfig.databaseUrl, ADMIN_DATABASE)
  const migrationUrl = withDatabase(databaseConfig.databaseUrl, MIGRATION_DATABASE)
  const runnerConfig = migrationRunnerConfig(migrationUrl)
  admin = new Client({ connectionString: adminUrl })
  await admin.connect()
  adminConnected = true
  await admin.query(`CREATE DATABASE "${MIGRATION_DATABASE}"`)
  databaseCreated = true
  checkClient = new Client({ connectionString: migrationUrl })
  await checkClient.connect()

  const expected = await expectedMigrationNames(runnerConfig)
  if (expected.length === 0) throw new Error(`no migrations found in ${runnerConfig.dir}`)

  const applied = await runUp(runnerConfig)
  assertMigrationSet(applied, expected, 'initial up did not apply every migration file')
  await assertMigrationCount(checkClient, runnerConfig.migrationsTable, expected.length, 'migration history does not match initial up')
  const objectsAfterUp = await applicationObjects(checkClient, runnerConfig)
  if (objectsAfterUp.length === 0) throw new Error('initial migrations created no schema objects')

  const reverted = await runDown(runnerConfig)
  assertMigrationSet(reverted, expected, 'down did not revert every migration')
  await assertMigrationCount(checkClient, runnerConfig.migrationsTable, 0, 'migration history is not empty after rollback')
  const objectsAfterDown = await applicationObjects(checkClient, runnerConfig)
  if (objectsAfterDown.length > 0) throw new Error(`rollback left objects: ${objectsAfterDown.join(', ')}`)

  const reapplied = await runUp(runnerConfig)
  assertMigrationSet(reapplied, expected, 'second up did not apply every migration')
  await assertMigrationCount(checkClient, runnerConfig.migrationsTable, expected.length, 'migration history does not match second up')
  const objectsAfterReapply = await applicationObjects(checkClient, runnerConfig)
  if (objectsAfterReapply.join('\n') !== objectsAfterUp.join('\n')) throw new Error('second up created a different schema object set')

  const rerun = await runUp(runnerConfig)
  if (rerun.length !== 0) throw new Error(`no-op up applied ${String(rerun.length)} migrations`)
  await assertMigrationCount(checkClient, runnerConfig.migrationsTable, expected.length, 'no-op up changed migration history')

  console.log(`migration round-trip passed: ${String(expected.length)} migrations, rerun up was a no-op`)
} catch (error) {
  failed = true
  console.error(error instanceof Error ? error.message : String(error))
} finally {
  if (checkClient !== undefined) await checkClient.end().catch(() => undefined)
  if (admin !== undefined) {
    if (adminConnected && databaseCreated) {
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
