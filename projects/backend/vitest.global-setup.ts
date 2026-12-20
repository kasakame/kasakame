import { existsSync } from 'node:fs'
import { Client } from 'pg'
import { migrationRunnerConfig, withDatabase } from './src/db.ts'

// Node 24 loads .env natively; CI provides DATABASE_URL directly.
if (existsSync('.env')) process.loadEnvFile()

/**
 * Prepare the throwaway test database: create it, point the app at it, and migrate.
 */
export async function setup(): Promise<void> {
  const appUrl = process.env.DATABASE_URL
  if (!appUrl) {
    throw new Error('DATABASE_URL is not set (copy .env.template to .env)')
  }
  const admin = new Client({ connectionString: withDatabase(appUrl, 'postgres') })
  await admin.connect()
  try {
    await admin.query('CREATE DATABASE kasakame_test')
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('already exists')) throw error
  } finally {
    await admin.end()
  }
  const testUrl = withDatabase(appUrl, 'kasakame_test')
  // eslint-disable-next-line require-atomic-updates -- global setup runs once before any test worker.
  process.env.DATABASE_URL = testUrl
  const { runner } = await import('node-pg-migrate')
  await runner({ ...migrationRunnerConfig(testUrl), direction: 'up' })
}
