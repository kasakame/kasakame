import { fileURLToPath } from 'node:url'
import type { Pool, PoolClient } from 'pg'
import { describe, expect, it, vi } from 'vitest'
import { closePool, createPool, migrationRunnerConfig, withDatabase, withTransaction } from './db.ts'

const DATABASE_URL = 'postgresql://user:pass@localhost:5432/kasakame'

describe('createPool', () => {
  it('sets timeouts and pool size from config', () => {
    const pool = createPool({ databaseUrl: DATABASE_URL, dbPoolMax: 3 })
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- pg Pool exposes runtime options not declared in @types/pg
    const { options } = pool as unknown as {
      options: { connectionTimeoutMillis: number; statement_timeout: number; query_timeout: number; max: number }
    }
    expect(options).toMatchObject({
      connectionTimeoutMillis: 5_000,
      statement_timeout: 10_000,
      query_timeout: 15_000,
      max: 3,
    })
    return pool.end()
  })
})

describe('closePool', () => {
  it('drains a pool once across repeated close requests', async () => {
    const pool = createPool({ databaseUrl: DATABASE_URL, dbPoolMax: 1 })
    const end = vi.spyOn(pool, 'end')

    const first = closePool(pool)
    const second = closePool(pool)

    expect(first).toBe(second)
    await first
    expect(end).toHaveBeenCalledTimes(1)
  })
})

describe('withDatabase', () => {
  it('replaces the database name while preserving connection parameters', () => {
    expect(withDatabase('postgresql://user:pass@localhost:5432/kasakame?sslmode=require', 'kasakame_test')).toBe(
      'postgresql://user:pass@localhost:5432/kasakame_test?sslmode=require',
    )
  })

  it('rejects malformed URLs and database names', () => {
    expect(() => withDatabase('not-a-url', 'kasakame_test')).toThrow()
    expect(() => withDatabase(DATABASE_URL, 'bad/name')).toThrow(/invalid database name/u)
  })
})

describe('migrationRunnerConfig', () => {
  it('points node-pg-migrate at the package migrations directory', () => {
    expect(migrationRunnerConfig(DATABASE_URL)).toStrictEqual({
      databaseUrl: DATABASE_URL,
      dir: fileURLToPath(new URL('../migrations/', import.meta.url)),
      schema: 'public',
      migrationsTable: 'pgmigrations',
      verbose: false,
      singleTransaction: true,
    })
  })
})

describe('withTransaction', () => {
  function fakePool(): {
    pool: Pool
    query: ReturnType<typeof vi.fn<(sql: string) => Promise<unknown>>>
    release: ReturnType<typeof vi.fn<(destroy?: boolean) => void>>
  } {
    const query = vi.fn<(sql: string) => Promise<unknown>>().mockResolvedValue({ rows: [] })
    const release = vi.fn<(destroy?: boolean) => void>()
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- minimal fake pg client/pool for transaction lifecycle tests
    const client = { query, release } as unknown as PoolClient
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- minimal fake pg client/pool for transaction lifecycle tests
    const pool = { connect: () => Promise.resolve(client) } as unknown as Pool
    return { pool, query, release }
  }

  it('commits and returns the client to the pool on success', async () => {
    const { pool, query, release } = fakePool()

    const result = await withTransaction(pool, async (client) => {
      await client.query('SELECT 1')
      return 'ok'
    })

    expect(result).toBe('ok')
    expect(query.mock.calls.map(([sql]) => sql)).toStrictEqual(['BEGIN', 'SELECT 1', 'COMMIT'])
    expect(release).toHaveBeenCalledWith()
  })

  it('rolls back and releases the client on failure', async () => {
    const { pool, query, release } = fakePool()

    await expect(
      withTransaction(pool, () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(query.mock.calls.map(([sql]) => sql)).toStrictEqual(['BEGIN', 'ROLLBACK'])
    expect(release).toHaveBeenCalledWith()
  })

  it('preserves the original error and discards the client when rollback fails', async () => {
    const { pool, query, release } = fakePool()
    const original = new Error('boom')
    query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error('rollback failed'))

    await expect(
      withTransaction(pool, () => {
        throw original
      }),
    ).rejects.toBe(original)
    expect(release).toHaveBeenCalledWith(true)
  })
})
