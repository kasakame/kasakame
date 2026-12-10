import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { contractsVersion, packTarball, resolvePackageOrExit, smokeEntry } from './packages.ts'

const [packageArg, tarballArg] = process.argv.slice(2)
const { config, dir: packageDir } = resolvePackageOrExit(packageArg)
const packageJson = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')) as {
  name?: unknown
  version?: unknown
}
const packageName = packageJson.name
const packageVersion = packageJson.version
if (typeof packageName !== 'string' || typeof packageVersion !== 'string') {
  console.error(`${packageDir}/package.json is missing name or version`)
  process.exit(1)
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kasakame-pack-smoke-'))
const packDir = path.join(tempDir, 'package')
const consumerDir = path.join(tempDir, 'consumer')
fs.mkdirSync(packDir)
fs.mkdirSync(consumerDir)

try {
  const tarball = tarballArg === undefined ? packTarball(packageDir, packDir) : path.resolve(tarballArg)
  assert.ok(fs.existsSync(tarball), `tarball is missing: ${tarball}`)

  console.log(`tarball contents:\n${execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' })}`)

  const overrides: Record<string, string> = {}
  // The SDK and CLI smokes must exercise unreleased local constants when CI installed them for this run.
  if (process.env.LOCAL_CONSTANTS === 'true' && (packageName === '@kasakame/sdk' || packageName === '@kasakame/cli')) {
    const localConstantsTarball = packTarball(path.resolve(packageDir, '../constants'), tempDir)
    overrides['@kasakame/constants'] = `file:${localConstantsTarball}`
  }
  // The CLI smoke must exercise the unreleased SDK when CI installed it for this run.
  if (process.env.LOCAL_SDK === 'true' && packageName === '@kasakame/cli') {
    const localSdkTarball = packTarball(path.resolve(packageDir, '../sdk'), tempDir)
    overrides['@kasakame/sdk'] = `file:${localSdkTarball}`
  }
  const consumerManifest: Record<string, unknown> = { name: 'pack-smoke', private: true, type: 'module' }
  if (Object.keys(overrides).length > 0) {
    // The package declares released ranges; overrides keep the smoke on the local tarballs.
    consumerManifest.overrides = overrides
  }
  fs.writeFileSync(path.join(consumerDir, 'package.json'), JSON.stringify(consumerManifest, null, 2))
  execFileSync('npm', ['install', '--no-audit', '--no-fund', tarball], { cwd: consumerDir, stdio: 'inherit' })

  const installedDir = path.join(consumerDir, 'node_modules', ...packageName.split('/'))
  const installed = JSON.parse(fs.readFileSync(path.join(installedDir, 'package.json'), 'utf8')) as {
    name?: unknown
    version?: unknown
  }
  assert.equal(installed.name, packageName, `installed name ${String(installed.name)}, expected ${packageName}`)
  assert.equal(installed.version, packageVersion, `installed version ${String(installed.version)}, expected ${packageVersion}`)
  assert.ok(fs.existsSync(path.join(installedDir, 'README.md')), 'installed package is missing README')
  assert.ok(fs.existsSync(path.join(installedDir, 'LICENSE')), 'installed package is missing LICENSE')

  const copiedSmoke = path.join(consumerDir, 'smoke-package.ts')
  fs.copyFileSync(smokeEntry(config), copiedSmoke)
  const env: NodeJS.ProcessEnv = { ...process.env, PACKAGE_NAME: packageName, PACKAGE_VERSION: packageVersion }
  if (config.specsVersion === true && env.EXPECTED_SPECS_VERSION === undefined) env.EXPECTED_SPECS_VERSION = contractsVersion()
  execFileSync(process.execPath, [copiedSmoke], { cwd: consumerDir, stdio: 'inherit', env })

  console.log(`${packageName}@${packageVersion} pack smoke passed`)
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true })
}
