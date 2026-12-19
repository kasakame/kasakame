import { describe, expect, it, vi } from 'vitest'

describe('db', () => {
  it('fails pool creation without DATABASE_URL', async () => {
    vi.stubEnv('DATABASE_URL', '')
    vi.resetModules()
    try {
      const { pool: freshPool } = await import('./db.ts')
      expect(() => freshPool()).toThrow()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('rejects malformed and non-postgres URLs', async () => {
    vi.resetModules()
    vi.stubEnv('DATABASE_URL', 'not-a-url')
    try {
      const { pool: freshPool } = await import('./db.ts')
      expect(() => freshPool()).toThrow(/valid URL/u)
    } finally {
      vi.unstubAllEnvs()
    }

    vi.resetModules()
    vi.stubEnv('DATABASE_URL', 'mysql://user:pass@localhost/kasakame')
    try {
      const { pool: freshPool } = await import('./db.ts')
      expect(() => freshPool()).toThrow(/postgres URL/u)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('reports idle client errors and closes the pool', async () => {
    vi.resetModules()
    const { closePool, pool: freshPool } = await import('./db.ts')
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    try {
      freshPool().emit('error', new Error('idle client dropped'))
      expect(write).toHaveBeenCalledWith('postgres pool error: idle client dropped\n')
      await closePool()
      await closePool()
    } finally {
      write.mockRestore()
    }
  })

  it('sets query timeout and configurable pool size', async () => {
    vi.resetModules()
    vi.stubEnv('DB_POOL_MAX', '3')
    try {
      const { closePool, pool: freshPool } = await import('./db.ts')
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- pg Pool exposes runtime options not declared in @types/pg
      const { options } = freshPool() as unknown as {
        options: { connectionTimeoutMillis: number; statement_timeout: number; query_timeout: number; max: number }
      }
      expect(options).toMatchObject({
        connectionTimeoutMillis: 5_000,
        statement_timeout: 10_000,
        query_timeout: 15_000,
        max: 3,
      })
      await closePool()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('defaults pool size to 10 and rejects invalid DB_POOL_MAX', async () => {
    vi.resetModules()
    vi.stubEnv('DB_POOL_MAX', undefined)
    try {
      const { closePool, pool: freshPool } = await import('./db.ts')
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- pg Pool exposes runtime options not declared in @types/pg
      const { options } = freshPool() as unknown as { options: { max: number } }
      expect(options.max).toBe(10)
      await closePool()
    } finally {
      vi.unstubAllEnvs()
    }

    for (const value of ['0', '101', 'abc']) {
      vi.resetModules()
      vi.stubEnv('DB_POOL_MAX', value)
      try {
        const { pool: freshPool } = await import('./db.ts')
        expect(() => freshPool()).toThrow(/DB_POOL_MAX must be an integer between 1 and 100/u)
      } finally {
        vi.unstubAllEnvs()
      }
    }
  })
})
