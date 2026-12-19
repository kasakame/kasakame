import { describe, expect, it, vi } from 'vitest'
import { closePool, createPool } from './db.ts'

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
