import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/db.ts', () => ({
  createPool: vi
    .fn<() => { on: (event: string, listener: (error: Error) => void) => void }>()
    .mockReturnValue({ on: vi.fn<(event: string, listener: (error: Error) => void) => void>() }),
  closePool: vi.fn<(pool: unknown) => Promise<void>>().mockResolvedValue(undefined),
}))
vi.mock('../src/uploads/abuse.ts', () => ({
  unblockAddress: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
}))

const SCRIPT = 'scripts/abuse-unblock.ts'
const VALID_ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

afterEach(() => {
  process.exitCode = 0
  vi.restoreAllMocks()
  vi.resetModules()
})

describe('abuse:unblock script', () => {
  it('prints usage and exits non-zero without arguments', () => {
    const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('usage: npm run abuse:unblock')
  })

  it('rejects unknown flags clearly', () => {
    const result = spawnSync(process.execPath, [SCRIPT, '--address', VALID_ADDRESS, '--unknown'], { encoding: 'utf8' })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("Unknown option '--unknown'")
    expect(result.stderr).toContain('usage: npm run abuse:unblock')
  })

  it('rejects an invalid address before touching the database', () => {
    const result = spawnSync(process.execPath, [SCRIPT, '--address', 'not-an-address'], { encoding: 'utf8' })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('invalid address: not-an-address')
  })

  it('unblocks the address and closes the pool', async () => {
    const { unblockAddress } = await import('../src/uploads/abuse.ts')
    const { closePool } = await import('../src/db.ts')
    vi.clearAllMocks()
    process.argv = [process.execPath, SCRIPT, '--address', VALID_ADDRESS]

    await import('./abuse-unblock.ts')

    expect(vi.mocked(unblockAddress)).toHaveBeenCalledWith(VALID_ADDRESS, expect.anything())
    expect(vi.mocked(closePool)).toHaveBeenCalledTimes(1)
    expect(process.exitCode).toBe(0)
  })

  it('reports database failures and exits non-zero', async () => {
    const { unblockAddress } = await import('../src/uploads/abuse.ts')
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.clearAllMocks()
    vi.mocked(unblockAddress).mockRejectedValueOnce(new Error('database down'))
    process.argv = [process.execPath, SCRIPT, '--address', VALID_ADDRESS]

    await import('./abuse-unblock.ts')

    expect(error).toHaveBeenCalledWith('database down')
    expect(process.exitCode).toBe(1)
  })
})
