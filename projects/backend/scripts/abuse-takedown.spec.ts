import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/db.ts', () => ({
  createPool: vi
    .fn<() => { on: (event: string, listener: (error: Error) => void) => void }>()
    .mockReturnValue({ on: vi.fn<(event: string, listener: (error: Error) => void) => void>() }),
  closePool: vi.fn<(pool: unknown) => Promise<void>>().mockResolvedValue(undefined),
}))
vi.mock('../src/uploads/abuse.ts', () => ({
  blockAddress: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  listUploadedCids: vi.fn<() => Promise<string[]>>().mockResolvedValue([]),
  recordTakedown: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
}))
vi.mock('../src/uploads/pinata.ts', () => ({
  unpinCid: vi.fn<() => Promise<'already-unpinned' | 'unpinned'>>().mockResolvedValue('unpinned'),
}))

const SCRIPT = 'scripts/abuse-takedown.ts'
const VALID_ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'
const CID = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'

afterEach(() => {
  process.exitCode = 0
  vi.resetModules()
  vi.unstubAllEnvs()
})

describe('abuse:takedown script', () => {
  it('prints usage and exits non-zero without arguments', () => {
    const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('usage: npm run abuse:takedown')
  })

  it('rejects empty or whitespace-only --reason before touching the database', () => {
    for (const reason of ['', '   ', '\t\n']) {
      const result = spawnSync(process.execPath, [SCRIPT, '--address', VALID_ADDRESS, '--reason', reason], {
        encoding: 'utf8',
      })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('usage: npm run abuse:takedown')
    }
  })

  it('rejects an invalid CID before touching Pinata', () => {
    const result = spawnSync(process.execPath, [SCRIPT, '--address', VALID_ADDRESS, '--reason', 'spam', '--cid', 'not-a-cid'], {
      encoding: 'utf8',
    })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('invalid CID: not-a-cid')
  })

  it('rejects unknown flags, missing values, and ambiguous flag sequences clearly', () => {
    const unknown = spawnSync(process.execPath, [SCRIPT, '--address', VALID_ADDRESS, '--reason', 'spam', '--unknown'], {
      encoding: 'utf8',
    })
    const missing = spawnSync(process.execPath, [SCRIPT, '--address', VALID_ADDRESS, '--reason'], { encoding: 'utf8' })
    const ambiguous = spawnSync(process.execPath, [SCRIPT, '--address', '--reason', 'spam'], { encoding: 'utf8' })
    const positional = spawnSync(process.execPath, [SCRIPT, 'unexpected'], { encoding: 'utf8' })

    expect(unknown.status).toBe(1)
    expect(unknown.stderr).toContain("Unknown option '--unknown'")
    expect(unknown.stderr).toContain('usage: npm run abuse:takedown')
    expect(missing.status).toBe(1)
    expect(missing.stderr).toContain("Option '--reason <value>' argument missing")
    expect(ambiguous.status).toBe(1)
    expect(ambiguous.stderr).toContain("Option '--address' argument is ambiguous")
    expect(positional.status).toBe(1)
    expect(positional.stderr).toContain("Unexpected argument 'unexpected'")
  })

  it('accepts repeated --cid flags and --flag=value syntax', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubEnv('PINATA_API_URL', 'http://127.0.0.1:9999/')
    const { blockAddress, recordTakedown } = await import('../src/uploads/abuse.ts')
    const { unpinCid } = await import('../src/uploads/pinata.ts')
    vi.clearAllMocks()
    vi.mocked(blockAddress).mockResolvedValue(undefined)
    vi.mocked(recordTakedown).mockResolvedValue(undefined)
    vi.mocked(unpinCid).mockResolvedValue('unpinned')
    process.argv = [process.execPath, SCRIPT, `--address=${VALID_ADDRESS}`, '--reason=spam', '--cid', CID, `--cid=${CID}`]

    await import('./abuse-takedown.ts')

    expect(vi.mocked(blockAddress)).toHaveBeenCalledWith(VALID_ADDRESS, 'spam', expect.anything())
    expect(vi.mocked(unpinCid)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(unpinCid)).toHaveBeenCalledWith(CID, { jwt: 'test-jwt', apiUrl: 'http://127.0.0.1:9999' })
    expect(vi.mocked(recordTakedown)).toHaveBeenCalledTimes(2)
    expect(process.exitCode).toBe(0)
  })

  it('rejects --all combined with --cid before touching the database', () => {
    const result = spawnSync(process.execPath, [SCRIPT, '--address', VALID_ADDRESS, '--reason', 'spam', '--all', '--cid', CID], {
      encoding: 'utf8',
    })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('--all cannot be combined with --cid')
    expect(result.stderr).toContain('usage: npm run abuse:takedown')
  })

  it('unpins every recorded CID for --all and records an audit row for each', async () => {
    const secondCid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const { blockAddress, listUploadedCids, recordTakedown } = await import('../src/uploads/abuse.ts')
    const { unpinCid } = await import('../src/uploads/pinata.ts')
    vi.clearAllMocks()
    vi.mocked(blockAddress).mockResolvedValue(undefined)
    vi.mocked(listUploadedCids).mockResolvedValue([CID, secondCid])
    vi.mocked(unpinCid).mockResolvedValue('unpinned')
    vi.mocked(recordTakedown).mockResolvedValue(undefined)
    process.argv = [process.execPath, SCRIPT, '--address', VALID_ADDRESS, '--reason', 'spam', '--all']

    await import('./abuse-takedown.ts')

    expect(vi.mocked(listUploadedCids)).toHaveBeenCalledWith(VALID_ADDRESS, expect.anything())
    expect(vi.mocked(unpinCid)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(recordTakedown)).toHaveBeenCalledWith(VALID_ADDRESS, CID, 'spam', 'unpinned', expect.anything())
    expect(vi.mocked(recordTakedown)).toHaveBeenCalledWith(VALID_ADDRESS, secondCid, 'spam', 'unpinned', expect.anything())
    expect(process.exitCode).toBe(0)
  })

  it('blocks an address with --all without unpinning when no uploads are recorded', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const { blockAddress, listUploadedCids } = await import('../src/uploads/abuse.ts')
    const { unpinCid } = await import('../src/uploads/pinata.ts')
    vi.clearAllMocks()
    vi.mocked(blockAddress).mockResolvedValue(undefined)
    vi.mocked(listUploadedCids).mockResolvedValue([])
    process.argv = [process.execPath, SCRIPT, '--address', VALID_ADDRESS, '--reason', 'spam', '--all']

    await import('./abuse-takedown.ts')

    expect(vi.mocked(blockAddress)).toHaveBeenCalledWith(VALID_ADDRESS, 'spam', expect.anything())
    expect(vi.mocked(listUploadedCids)).toHaveBeenCalledWith(VALID_ADDRESS, expect.anything())
    expect(vi.mocked(unpinCid)).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(0)
  })

  it('blocks the address before unpinning and records the outcome', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const { blockAddress, recordTakedown } = await import('../src/uploads/abuse.ts')
    const { unpinCid } = await import('../src/uploads/pinata.ts')
    const calls: string[] = []
    vi.mocked(blockAddress).mockImplementation(() => {
      calls.push('block')
      return Promise.resolve()
    })
    vi.mocked(unpinCid).mockImplementation(() => {
      calls.push('unpin')
      return Promise.resolve('unpinned')
    })
    vi.mocked(recordTakedown).mockImplementation(() => {
      calls.push('record')
      return Promise.resolve()
    })
    process.argv = [process.execPath, SCRIPT, '--address', VALID_ADDRESS, '--reason', 'spam', '--cid', CID]

    await import('./abuse-takedown.ts')

    expect(calls).toStrictEqual(['block', 'unpin', 'record'])
    expect(process.exitCode).toBe(0)
  })

  it('blocks an address without CIDs or Pinata credentials', async () => {
    vi.stubEnv('PINATA_JWT', '')
    const { blockAddress } = await import('../src/uploads/abuse.ts')
    const { unpinCid } = await import('../src/uploads/pinata.ts')
    vi.clearAllMocks()
    process.argv = [process.execPath, SCRIPT, '--address', VALID_ADDRESS, '--reason', 'spam']

    await import('./abuse-takedown.ts')

    expect(vi.mocked(blockAddress)).toHaveBeenCalledWith(VALID_ADDRESS, 'spam', expect.anything())
    expect(vi.mocked(unpinCid)).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(0)
  })

  it('rejects an invalid PINATA_API_URL before blocking the address', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubEnv('PINATA_API_URL', 'not-a-url')
    const { blockAddress } = await import('../src/uploads/abuse.ts')
    vi.clearAllMocks()
    process.argv = [process.execPath, SCRIPT, '--address', VALID_ADDRESS, '--reason', 'spam', '--all']

    await import('./abuse-takedown.ts')

    expect(vi.mocked(blockAddress)).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(1)
  })

  it('records a failed unpin and exits non-zero', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const { recordTakedown } = await import('../src/uploads/abuse.ts')
    const { unpinCid } = await import('../src/uploads/pinata.ts')
    vi.mocked(unpinCid).mockRejectedValueOnce(new Error('pinata down'))
    process.argv = [process.execPath, SCRIPT, '--address', VALID_ADDRESS, '--reason', 'spam', '--cid', CID]

    await import('./abuse-takedown.ts')

    expect(vi.mocked(recordTakedown)).toHaveBeenCalledWith(VALID_ADDRESS, CID, 'spam', 'failed', expect.anything())
    expect(process.exitCode).toBe(1)
  })
})
