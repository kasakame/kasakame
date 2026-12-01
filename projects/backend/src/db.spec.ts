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
})
