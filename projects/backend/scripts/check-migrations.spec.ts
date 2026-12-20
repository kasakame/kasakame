import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const SCRIPT = 'scripts/check-migrations.ts'

describe('db:check script', () => {
  it('rejects invalid database configuration without creating a database', () => {
    const result = spawnSync(process.execPath, [SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: 'not-a-url' },
    })

    expect(result.status).toBe(1)
    expect(result.stderr.trim()).toBe('DATABASE_URL must be a valid URL')
  })
})
