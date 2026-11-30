import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stagePackage } from './stage-package'

const originalArgv = process.argv
const tempDirs: string[] = []
const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})

function makeProject(): string {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kasakame-stage-package-'))
  tempDirs.push(projectDir)
  return projectDir
}

function writeArtifact(projectDir: string, relativePath: string): void {
  const file = path.join(projectDir, 'smart_contracts', 'artifacts', relativePath)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, relativePath)
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.doUnmock('node:fs')
  vi.resetModules()
  process.argv = originalArgv
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('stagePackage', () => {
  it('copies each artifact kind into its package folder and drops stale output', () => {
    const projectDir = makeProject()
    for (const name of ['Campaign.arc56.json', 'Campaign.arc32.json', 'Campaign.teal', 'Campaign.puya.map']) {
      writeArtifact(projectDir, path.join('campaign', name))
    }
    writeArtifact(projectDir, path.join('campaign', 'notes.txt'))
    writeArtifact(projectDir, 'Campaign.arc56.json')
    fs.mkdirSync(path.join(projectDir, 'smart_contracts', 'artifacts', 'campaign', 'nested'))
    fs.mkdirSync(path.join(projectDir, 'dist'), { recursive: true })
    fs.writeFileSync(path.join(projectDir, 'dist', 'stale.txt'), 'stale')

    expect(stagePackage(projectDir)).toBe(4)

    const dist = path.join(projectDir, 'dist')
    expect(fs.readdirSync(dist).sort()).toStrictEqual(['arc32', 'arc56', 'puya', 'teal'])
    expect(fs.existsSync(path.join(dist, 'arc56', 'campaign', 'Campaign.arc56.json'))).toBe(true)
    expect(fs.existsSync(path.join(dist, 'arc32', 'campaign', 'Campaign.arc32.json'))).toBe(true)
    expect(fs.existsSync(path.join(dist, 'teal', 'campaign', 'Campaign.teal'))).toBe(true)
    expect(fs.existsSync(path.join(dist, 'puya', 'campaign', 'Campaign.puya.map'))).toBe(true)
    expect(fs.existsSync(path.join(dist, 'stale.txt'))).toBe(false)
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('staged 4 artifacts'))
  })

  it('fails when the artifacts directory is missing', () => {
    const projectDir = makeProject()

    expect(() => stagePackage(projectDir)).toThrow('no compiled artifacts at')
  })

  it('fails when no artifact file is packageable', () => {
    const projectDir = makeProject()
    writeArtifact(projectDir, path.join('campaign', 'notes.txt'))

    expect(() => stagePackage(projectDir)).toThrow('no packageable artifacts found under')
  })
})

describe('CLI guard', () => {
  it('stages the project when the module is the process entry', async () => {
    const guardFs = {
      existsSync: vi.fn(() => true),
      rmSync: vi.fn(),
      readdirSync: vi.fn((dir: string) =>
        dir.endsWith(`${path.sep}artifacts`)
          ? [{ name: 'campaign', isDirectory: () => true }]
          : [{ name: 'Campaign.teal', isFile: () => true }],
      ),
      mkdirSync: vi.fn(),
      copyFileSync: vi.fn(),
    }
    process.argv = ['node', path.resolve(__dirname, 'stage-package.ts')]
    vi.doMock('node:fs', () => ({ default: guardFs }))
    vi.resetModules()

    await import('./stage-package')

    expect(guardFs.copyFileSync).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(path.join('smart_contracts', 'artifacts', 'campaign', 'Campaign.teal')),
      expect.stringContaining(path.join('dist', 'teal', 'campaign', 'Campaign.teal')),
    )
  })

  it('does not stage when there is no process entry', async () => {
    const guardFs = {
      existsSync: vi.fn(() => true),
      rmSync: vi.fn(),
      readdirSync: vi.fn(() => []),
      mkdirSync: vi.fn(),
      copyFileSync: vi.fn(),
    }
    process.argv = ['node']
    vi.doMock('node:fs', () => ({ default: guardFs }))
    vi.resetModules()

    await import('./stage-package')

    expect(guardFs.existsSync).not.toHaveBeenCalled()
  })
})
