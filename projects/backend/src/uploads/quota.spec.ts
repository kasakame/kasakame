import type { PoolClient } from 'pg'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetUploadState, testPool } from '../test-fixtures.ts'
import {
  ALERT_UPLOAD_BYTES,
  DAILY_UPLOAD_BYTES,
  GLOBAL_DAILY_UPLOAD_BYTES,
  remainingUploadBytes,
  reserveUpload,
  secondsUntilUtcMidnight,
} from './quota.ts'

const ADDRESS = 'QUOTA_TEST_ADDRESS'

function quotaClient(): {
  client: PoolClient
  query: ReturnType<typeof vi.fn<(sql: string, values?: unknown[]) => Promise<unknown>>>
  release: ReturnType<typeof vi.fn<(err?: Error | boolean) => void>>
} {
  const query = vi.fn<(sql: string, values?: unknown[]) => Promise<unknown>>()
  const release = vi.fn<(err?: Error | boolean) => void>()
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- fake pool client for rollback tests
  return { client: { query, release } as unknown as PoolClient, query, release }
}

describe('reserveUpload', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await resetUploadState()
  })

  it('accumulates bytes and alerts once at the threshold', async () => {
    expect(await reserveUpload(ADDRESS, ALERT_UPLOAD_BYTES - 1, testPool())).toStrictEqual({ allowed: true, alert: false })
    expect(await reserveUpload(ADDRESS, 2, testPool())).toStrictEqual({ allowed: true, alert: true })
    expect(await reserveUpload(ADDRESS, 1, testPool())).toStrictEqual({ allowed: true, alert: false })
  })

  it('rejects uploads over the daily limit', async () => {
    expect(await reserveUpload(ADDRESS, DAILY_UPLOAD_BYTES, testPool())).toStrictEqual({ allowed: true, alert: true })
    expect(await reserveUpload(ADDRESS, 1, testPool())).toStrictEqual({ allowed: false, alert: false })
  })

  it('rejects a single upload larger than the daily limit', async () => {
    expect(await reserveUpload(ADDRESS, DAILY_UPLOAD_BYTES + 1, testPool())).toStrictEqual({ allowed: false, alert: false })
  })

  it('rejects invalid byte counts before touching Postgres', async () => {
    const connect = vi.spyOn(testPool(), 'connect')

    for (const bytes of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(reserveUpload(ADDRESS, bytes, testPool())).rejects.toThrow(RangeError)
    }

    expect(connect).not.toHaveBeenCalled()
  })

  it('keeps budgets separate per address', async () => {
    expect(await reserveUpload(ADDRESS, DAILY_UPLOAD_BYTES, testPool())).toStrictEqual({ allowed: true, alert: true })
    expect(await reserveUpload(`${ADDRESS}_2`, 1, testPool())).toStrictEqual({ allowed: true, alert: false })
  })

  it('reports remaining address bytes', async () => {
    expect(await remainingUploadBytes(ADDRESS, testPool())).toBe(DAILY_UPLOAD_BYTES)
    await reserveUpload(ADDRESS, 10, testPool())
    expect(await remainingUploadBytes(ADDRESS, testPool())).toBe(DAILY_UPLOAD_BYTES - 10)
    await reserveUpload(ADDRESS, DAILY_UPLOAD_BYTES - 10, testPool())
    expect(await remainingUploadBytes(ADDRESS, testPool())).toBe(0)
  })

  it('reports the smaller of address and global remaining', async () => {
    await testPool().query("INSERT INTO upload_global_quotas (day, bytes) VALUES ((now() AT TIME ZONE 'UTC')::date, $1)", [
      GLOBAL_DAILY_UPLOAD_BYTES - 5,
    ])
    expect(await remainingUploadBytes(ADDRESS, testPool())).toBe(5)
  })

  it('stores both quota rows under the UTC day', async () => {
    await reserveUpload(ADDRESS, 10, testPool())

    const local = await testPool().query<{ matches: boolean }>(
      "SELECT day = (now() AT TIME ZONE 'UTC')::date AS matches FROM upload_quotas WHERE address = $1",
      [ADDRESS],
    )
    const global = await testPool().query<{ matches: boolean }>(
      "SELECT day = (now() AT TIME ZONE 'UTC')::date AS matches FROM upload_global_quotas",
    )

    expect(local.rows[0]?.matches).toBe(true)
    expect(global.rows[0]?.matches).toBe(true)
  })

  it('rolls back a failed reservation and returns the client to the pool', async () => {
    const { client, query, release } = quotaClient()
    query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error('insert failed')).mockResolvedValueOnce({ rows: [] })
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- overloaded pool connect mock
    vi.spyOn(testPool(), 'connect').mockImplementation((() => Promise.resolve(client)) as never)

    await expect(reserveUpload(ADDRESS, 10, testPool())).rejects.toThrow('insert failed')
    expect(query.mock.calls.map(([sql]) => sql)).toStrictEqual(['BEGIN', expect.stringContaining('INSERT INTO upload_quotas'), 'ROLLBACK'])
    expect(release).toHaveBeenCalledWith()
  })

  it('preserves the original error and discards the client when rollback fails', async () => {
    const { client, query, release } = quotaClient()
    const original = new Error('insert failed')
    query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(original).mockRejectedValueOnce(new Error('rollback failed'))
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- overloaded pool connect mock
    vi.spyOn(testPool(), 'connect').mockImplementation((() => Promise.resolve(client)) as never)

    await expect(reserveUpload(ADDRESS, 10, testPool())).rejects.toBe(original)
    expect(release).toHaveBeenCalledWith(true)
  })

  it('rolls back the address reservation when the global budget is full', async () => {
    const wallets = Array.from(
      { length: Math.floor(GLOBAL_DAILY_UPLOAD_BYTES / DAILY_UPLOAD_BYTES) },
      (_, index) => `${ADDRESS}_${String(index)}`,
    )
    for (const wallet of wallets) {
      expect((await reserveUpload(wallet, DAILY_UPLOAD_BYTES, testPool())).allowed).toBe(true)
    }
    const remainder = GLOBAL_DAILY_UPLOAD_BYTES - wallets.length * DAILY_UPLOAD_BYTES
    expect((await reserveUpload(`${ADDRESS}_last`, remainder, testPool())).allowed).toBe(true)
    const rejected = `${ADDRESS}_over`
    expect(await reserveUpload(rejected, 1, testPool())).toStrictEqual({ allowed: false, alert: false })
    const { rows } = await testPool().query('SELECT 1 FROM upload_quotas WHERE address = $1', [rejected])
    expect(rows).toHaveLength(0)
  })
})

describe('secondsUntilUtcMidnight', () => {
  it('returns whole seconds until the next UTC midnight reset', () => {
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 5, 1, 0, 0, 0, 0))).toBe(86_400)
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 5, 1, 12, 0, 0, 0))).toBe(43_200)
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 5, 1, 23, 59, 59, 1))).toBe(1)
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 5, 1, 23, 59, 58, 500))).toBe(2)
    const live = secondsUntilUtcMidnight()
    expect(live).toBeGreaterThanOrEqual(1)
    expect(live).toBeLessThanOrEqual(86_400)
  })
})
