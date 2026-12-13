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
})
