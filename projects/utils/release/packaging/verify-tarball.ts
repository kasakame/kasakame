import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { packTarball, resolvePackageOrExit } from './packages.ts'

const [packageArg, tarballArg] = process.argv.slice(2)
const { config, dir: packageDir } = resolvePackageOrExit(packageArg)

let tarball: string
let tempDir: string | undefined
if (tarballArg === undefined) {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kasakame-verify-'))
  tarball = packTarball(packageDir, tempDir)
} else {
  tarball = path.resolve(tarballArg)
}

try {
  // Verify the packed manifest, which prepack scripts may rewrite, instead of the working copy.
  const packageJson = JSON.parse(execFileSync('tar', ['-xOzf', tarball, 'package/package.json'], { encoding: 'utf8' })) as Record<
    string,
    unknown
  >
  for (const field of ['name', 'version', 'description', 'license'] as const) {
    assert.equal(typeof packageJson[field], 'string', `package.json is missing ${field}`)
  }
  assert.equal(packageJson.name, config.name, `package name must be ${config.name}`)
  assert.ok(Array.isArray(packageJson.keywords) && packageJson.keywords.length > 0, 'package.json is missing keywords')
  assert.ok(packageJson.author, 'package.json is missing author')
  assert.equal(typeof packageJson.homepage, 'string', 'package.json is missing homepage')
  assert.equal(typeof (packageJson.bugs as { url?: unknown } | undefined)?.url, 'string', 'package.json is missing bugs.url')
  assert.equal(typeof packageJson.repository, 'object', 'package.json is missing repository')
  assert.equal(
    typeof (packageJson.repository as { directory?: unknown }).directory,
    'string',
    'package.json is missing repository.directory',
  )
  assert.equal(typeof (packageJson.engines as { node?: unknown } | undefined)?.node, 'string', 'package.json is missing engines.node')
  assert.equal((packageJson.publishConfig as { access?: unknown } | undefined)?.access, 'public', 'publishConfig.access must be public')
  assert.ok(Array.isArray(packageJson.files) && packageJson.files.length > 0, 'package.json is missing files')
  if (config.files !== undefined) assert.deepEqual(packageJson.files, config.files, `files must be ${JSON.stringify(config.files)}`)
  if (config.noMain === true) assert.equal(packageJson.main, undefined, 'the data package must not declare main')

  const files = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' })
    .split('\n')
    .filter((file) => file.length > 0 && !file.endsWith('/'))
    .map((file) => file.replace(/^package\//u, ''))

  for (const required of ['package.json', 'README.md', 'LICENSE']) {
    assert.ok(files.includes(required), `tarball is missing ${required}`)
  }

  // Only relative entry targets are files; bare specifiers stay external.
  const entryPoints = new Set<string>()
  const collectEntryPoints = (value: unknown): void => {
    if (typeof value === 'string') {
      if (value.startsWith('./')) entryPoints.add(value.slice(2))
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) collectEntryPoints(item)
      return
    }
    if (typeof value === 'object' && value !== null) {
      for (const item of Object.values(value)) collectEntryPoints(item)
    }
  }
  for (const field of ['main', 'types', 'bin', 'exports'] as const) collectEntryPoints(packageJson[field])
  for (const entry of entryPoints) {
    assert.ok(files.includes(entry), `tarball is missing entry point ${entry}`)
  }

  for (const wanted of config.expected) {
    const matches = wanted.endsWith('/') ? files.some((file) => file.startsWith(wanted)) : files.includes(wanted)
    assert.ok(matches, `tarball is missing ${wanted}`)
  }
  for (const file of files) {
    for (const text of ['node_modules/', 'coverage/', '.tar.gz', '.tgz', ...config.forbid]) {
      assert.ok(!file.includes(text), `tarball must not contain ${text}: ${file}`)
    }
  }

  console.log(`tarball verified: ${path.basename(tarball)} (${String(files.length)} files)`)
} finally {
  if (tempDir !== undefined) fs.rmSync(tempDir, { recursive: true, force: true })
}
