import { runner } from 'node-pg-migrate'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEmailCipher, EMAIL_AUTH_TAG_BYTES, EMAIL_IV_BYTES, EMAIL_KEY_VERSION } from './contacts.ts'

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url))
const MIGRATION = '009-notification-contacts.cjs'

function databaseUrl(): string {
  const url = process.env.DATABASE_URL
  if (url === undefined) throw new Error('DATABASE_URL is not set')
  return url
}

interface MigrationFixture {
  client: Client
  schema: string
  run: (direction: 'up' | 'down') => Promise<unknown>
  cleanup: () => Promise<void>
}

async function createMigrationFixture(): Promise<MigrationFixture> {
  const schema = `migration_009_${randomUUID().replaceAll('-', '')}`
  const url = databaseUrl()
  const client = new Client({ connectionString: url })
  await client.connect()
  const migrationDir = await mkdtemp(join(tmpdir(), 'kasakame-migration-009-'))
  try {
    await copyFile(join(MIGRATIONS_DIR, MIGRATION), join(migrationDir, MIGRATION))
    await client.query(`CREATE SCHEMA ${schema}`)
    await client.query(`SET search_path TO ${schema}`)
  } catch (error) {
    await rm(migrationDir, { recursive: true, force: true })
    await client.end()
    throw error
  }
  const run = (direction: 'up' | 'down'): Promise<unknown> =>
    runner({
      databaseUrl: url,
      dir: migrationDir,
      direction,
      schema,
      migrationsTable: 'pgmigrations',
      verbose: false,
      singleTransaction: true,
    })
  const cleanup = async (): Promise<void> => {
    try {
      await client.query('SET search_path TO pg_catalog, public')
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    } finally {
      await client.end()
      await rm(migrationDir, { recursive: true, force: true })
    }
  }
  return { client, schema, run, cleanup }
}

interface ContactRow {
  address: string
  email_ciphertext: Buffer
  email_iv: Buffer
  email_auth_tag: Buffer
  key_version: number
}

describe('009 notification contacts migration', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('backfills existing emails encrypted and restores stored contacts on rollback', async () => {
    const fixture = await createMigrationFixture()
    const key = Buffer.alloc(32, 11)
    const keyBase64 = key.toString('base64')
    vi.stubEnv('EMAIL_ENCRYPTION_KEY', keyBase64)
    try {
      const { client, schema, run } = fixture
      await client.query('CREATE TABLE profiles (address text PRIMARY KEY, email text)')
      const existing = [
        { address: 'ADDR-ONE', email: 'one@example.com' },
        { address: 'ADDR-TWO', email: "o'brien@example.com" },
      ]
      for (const row of existing) {
        await client.query('INSERT INTO profiles (address, email) VALUES ($1, $2)', [row.address, row.email])
      }

      await run('up')

      const droppedEmail = await client.query(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'profiles' AND column_name = 'email'",
        [schema],
      )
      expect(droppedEmail.rowCount).toBe(0)
      const contacts = await client.query<ContactRow>(
        'SELECT address, email_ciphertext, email_iv, email_auth_tag, key_version FROM notification_contacts ORDER BY address',
      )
      expect(contacts.rows).toHaveLength(existing.length)
      const cipher = createEmailCipher(key)
      for (const [index, contact] of contacts.rows.entries()) {
        expect(contact.email_iv).toHaveLength(EMAIL_IV_BYTES)
        expect(contact.email_auth_tag).toHaveLength(EMAIL_AUTH_TAG_BYTES)
        expect(contact.key_version).toBe(EMAIL_KEY_VERSION)
        expect(
          cipher.decrypt(
            {
              ciphertext: contact.email_ciphertext,
              iv: contact.email_iv,
              authTag: contact.email_auth_tag,
              keyVersion: contact.key_version,
            },
            contact.address,
          ),
        ).toBe(existing[index]?.email)
      }

      const added = { address: 'ADDR-THREE', email: 'new@example.com' }
      await client.query('INSERT INTO profiles (address) VALUES ($1)', [added.address])
      const encrypted = cipher.encrypt(added.email, added.address)
      await client.query(
        'INSERT INTO notification_contacts (address, email_ciphertext, email_iv, email_auth_tag, key_version) VALUES ($1, $2, $3, $4, $5)',
        [added.address, encrypted.ciphertext, encrypted.iv, encrypted.authTag, encrypted.keyVersion],
      )

      vi.stubEnv('EMAIL_ENCRYPTION_KEY', '')
      await expect(run('down')).rejects.toThrow(/EMAIL_ENCRYPTION_KEY is required/u)
      expect((await client.query('SELECT 1 FROM notification_contacts')).rowCount).toBe(3)

      vi.stubEnv('EMAIL_ENCRYPTION_KEY', keyBase64)
      await run('down')
      const restored = await client.query<{ address: string; email: string | null }>('SELECT address, email FROM profiles ORDER BY address')
      expect(restored.rows).toStrictEqual([
        { address: 'ADDR-ONE', email: 'one@example.com' },
        { address: 'ADDR-THREE', email: 'new@example.com' },
        { address: 'ADDR-TWO', email: "o'brien@example.com" },
      ])
      const contactsTable = await client.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = 'notification_contacts'",
        [schema],
      )
      expect(contactsTable.rowCount).toBe(0)
    } finally {
      await fixture.cleanup()
    }
  })

  it('migrates and rolls back an empty table without an encryption key', async () => {
    const fixture = await createMigrationFixture()
    try {
      const { client, schema, run } = fixture
      await client.query('CREATE TABLE profiles (address text PRIMARY KEY, email text)')
      vi.stubEnv('EMAIL_ENCRYPTION_KEY', '')
      await run('up')
      const dropped = await client.query(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'profiles' AND column_name = 'email'",
        [schema],
      )
      expect(dropped.rowCount).toBe(0)
      await run('down')
      const restored = await client.query(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'profiles' AND column_name = 'email'",
        [schema],
      )
      expect(restored.rowCount).toBe(1)
    } finally {
      await fixture.cleanup()
    }
  })

  it('rejects missing, placeholder, and malformed keys without changing existing emails', async () => {
    const fixture = await createMigrationFixture()
    try {
      const { client, schema, run } = fixture
      await client.query('CREATE TABLE profiles (address text PRIMARY KEY, email text)')
      await client.query('INSERT INTO profiles (address, email) VALUES ($1, $2)', ['ADDR-ONE', 'keep@example.com'])
      for (const [key, message] of [
        ['', /EMAIL_ENCRYPTION_KEY is required/u],
        ['change-me', /EMAIL_ENCRYPTION_KEY is a placeholder/u],
        [Buffer.alloc(31, 7).toString('base64'), /base64-encoded 32-byte key/u],
      ] as const) {
        vi.stubEnv('EMAIL_ENCRYPTION_KEY', key)
        await expect(run('up')).rejects.toThrow(message)
        const preserved = await client.query<{ email: string }>('SELECT email FROM profiles WHERE address = $1', ['ADDR-ONE'])
        expect(preserved.rows).toStrictEqual([{ email: 'keep@example.com' }])
      }
      const contactsTable = await client.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = 'notification_contacts'",
        [schema],
      )
      expect(contactsTable.rowCount).toBe(0)
    } finally {
      await fixture.cleanup()
    }
  })
})
