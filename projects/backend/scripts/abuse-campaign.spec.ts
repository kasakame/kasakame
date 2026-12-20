import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as ModerationStore from '../src/moderation/store.ts'

vi.mock('../src/db.ts', () => ({
  createPool: vi
    .fn<() => { on: (event: string, listener: (error: Error) => void) => void }>()
    .mockReturnValue({ on: vi.fn<(event: string, listener: (error: Error) => void) => void>() }),
  closePool: vi.fn<(pool: unknown) => Promise<void>>().mockResolvedValue(undefined),
}))
vi.mock('../src/moderation/store.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof ModerationStore>()
  return {
    ...actual,
    hideCampaign: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    unhideCampaign: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  }
})

const SCRIPT = 'scripts/abuse-campaign.ts'

afterEach(() => {
  process.exitCode = 0
  vi.restoreAllMocks()
  vi.resetModules()
})

describe('abuse:campaign script', () => {
  it('prints usage and exits non-zero without arguments', () => {
    const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('usage: npm run abuse:campaign')
  })

  it('rejects unknown flags and mode errors clearly', () => {
    const unknown = spawnSync(process.execPath, [SCRIPT, '--app-id', '42', '--hide', '--unknown'], { encoding: 'utf8' })
    const neither = spawnSync(process.execPath, [SCRIPT, '--app-id', '42'], { encoding: 'utf8' })
    const both = spawnSync(process.execPath, [SCRIPT, '--app-id', '42', '--hide', '--unhide'], { encoding: 'utf8' })

    expect(unknown.status).toBe(1)
    expect(unknown.stderr).toContain("Unknown option '--unknown'")
    expect(neither.status).toBe(1)
    expect(neither.stderr).toContain('pass exactly one of --hide or --unhide')
    expect(both.status).toBe(1)
    expect(both.stderr).toContain('pass exactly one of --hide or --unhide')
  })

  it('rejects malformed and overflowing app ids', () => {
    for (const appId of ['0', '-1', 'abc', '0012', '18446744073709551616']) {
      const result = spawnSync(process.execPath, [SCRIPT, `--app-id=${appId}`, '--hide'], { encoding: 'utf8' })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain(`invalid app id: ${appId}`)
    }
  })

  it('hides a campaign and closes the pool', async () => {
    const { hideCampaign } = await import('../src/moderation/store.ts')
    const { closePool } = await import('../src/db.ts')
    vi.clearAllMocks()
    process.argv = [process.execPath, SCRIPT, '--app-id=42', '--hide']

    await import('./abuse-campaign.ts')

    expect(vi.mocked(hideCampaign)).toHaveBeenCalledWith('42', expect.anything())
    expect(vi.mocked(closePool)).toHaveBeenCalledTimes(1)
    expect(process.exitCode).toBe(0)
  })

  it('unhides a campaign and closes the pool', async () => {
    const { unhideCampaign } = await import('../src/moderation/store.ts')
    const { closePool } = await import('../src/db.ts')
    vi.clearAllMocks()
    process.argv = [process.execPath, SCRIPT, '--app-id', '18446744073709551615', '--unhide']

    await import('./abuse-campaign.ts')

    expect(vi.mocked(unhideCampaign)).toHaveBeenCalledWith('18446744073709551615', expect.anything())
    expect(vi.mocked(closePool)).toHaveBeenCalledTimes(1)
    expect(process.exitCode).toBe(0)
  })

  it('reports database failures and exits non-zero', async () => {
    const { hideCampaign } = await import('../src/moderation/store.ts')
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.clearAllMocks()
    vi.mocked(hideCampaign).mockRejectedValueOnce(new Error('database down'))
    process.argv = [process.execPath, SCRIPT, '--app-id', '42', '--hide']

    await import('./abuse-campaign.ts')

    expect(error).toHaveBeenCalledWith('database down')
    expect(process.exitCode).toBe(1)
  })
})
