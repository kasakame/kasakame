import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const SCRIPT = 'scripts/upload-image.ts'
const CID = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const DEFAULT_GATEWAY = 'https://green-cooperative-koi-991.mypinata.cloud/ipfs/'

async function withImageFile(run: (file: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'kasakame-upload-image-'))
  const file = join(directory, 'cover.png')
  await writeFile(file, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  try {
    await run(file)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

afterEach(() => {
  process.exitCode = 0
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('upload-image script', () => {
  it('rejects .svg files before reading or sending a request', () => {
    const result = spawnSync(process.execPath, [SCRIPT, 'cover.svg'], {
      encoding: 'utf8',
      env: { ...process.env, APP_URI: 'http://localhost:5173', COOKIE: 'session=test' },
    })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('unknown image extension ".svg"')
    expect(result.stderr).toContain('supported: .png, .jpg, .jpeg, .gif, .webp')
  })

  it('prints the default IPFS gateway URL', async () => {
    await withImageFile(async (file) => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(JSON.stringify({ cid: CID }), { status: 200, headers: { 'content-type': 'application/json' } }))
      vi.stubGlobal('fetch', fetchMock)
      vi.stubEnv('APP_URI', 'http://localhost:5173')
      vi.stubEnv('BASE_URL', 'http://localhost:3001')
      vi.stubEnv('COOKIE', 'session=test')
      vi.stubEnv('IPFS_GATEWAY', '')
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
      process.argv = [process.execPath, SCRIPT, file]

      await import('./upload-image.ts')

      expect(fetchMock.mock.calls[0]?.[0]).toBe('http://localhost:3001/uploads?filename=cover.png')
      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', headers: { cookie: 'session=test' } })
      expect(log).toHaveBeenCalledWith(`CID=${CID}`)
      expect(log).toHaveBeenCalledWith(`URI=ipfs://${CID}`)
      expect(log).toHaveBeenCalledWith(`GATEWAY=${DEFAULT_GATEWAY}${CID}`)
    })
  })

  it('reads and normalizes the IPFS gateway from IPFS_GATEWAY', async () => {
    await withImageFile(async (file) => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn<typeof fetch>()
          .mockResolvedValue(new Response(JSON.stringify({ cid: CID }), { status: 200, headers: { 'content-type': 'application/json' } })),
      )
      vi.stubEnv('APP_URI', 'http://localhost:5173')
      vi.stubEnv('BASE_URL', 'http://localhost:3001')
      vi.stubEnv('COOKIE', 'session=test')
      vi.stubEnv('IPFS_GATEWAY', ' https://gateway.example/ipfs/// ')
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
      process.argv = [process.execPath, SCRIPT, file]

      await import('./upload-image.ts')

      expect(log).toHaveBeenCalledWith(`GATEWAY=https://gateway.example/ipfs/${CID}`)
    })
  })

  it('rejects a malformed IPFS_GATEWAY', () => {
    const result = spawnSync(process.execPath, [SCRIPT, 'cover.png'], {
      encoding: 'utf8',
      env: { ...process.env, APP_URI: 'http://localhost:5173', COOKIE: 'session=test', IPFS_GATEWAY: 'not-a-url' },
    })

    expect(result.status).toBe(1)
    expect(result.stderr.trim()).toBe('IPFS_GATEWAY must be a valid http(s) URL')
  })
})
