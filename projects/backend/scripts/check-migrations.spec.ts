import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const SCRIPT = 'scripts/check-migrations.ts'
const SCRIPT_TIMEOUT_MS = 15_000

describe('db:check script', () => {
  it(
    'runs the full migration round-trip against a throwaway database',
    () => {
      const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })

      expect(result.status).toBe(0)
      expect(result.stdout).toMatch(/migration round-trip passed: \d+ migrations, rerun up was a no-op/u)
    },
    SCRIPT_TIMEOUT_MS,
  )

  it('rejects invalid database configuration before creating a database', () => {
    const result = spawnSync(process.execPath, [SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: 'not-a-url' },
    })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('DATABASE_URL must be a valid URL')
  })
})
