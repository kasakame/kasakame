import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

/** Repository root, resolved from this file so the commands work from any directory. */
export const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

/** Package-specific tarball expectations. */
export interface PackageCheck {
  /** Package directory relative to the repository root. */
  dir: string
  /** Expected package name. */
  name: string
  /** Smoke entry under projects/utils/release/smoke. */
  smoke: string
  /** Tarball paths that must exist. */
  expected: string[]
  /** Text that must not appear in a tarball path. */
  forbid: string[]
  /** Exact `files` field, when the package pins it. */
  files?: string[]
  /** Reject a `main` field on a data-only package. */
  noMain?: boolean
  /** Require the SDK's SPECS_VERSION to match the contracts package. */
  specsVersion?: boolean
}

export const PACKAGE_CHECKS: Record<string, PackageCheck> = {
  contracts: {
    dir: 'projects/contracts',
    name: '@kasakame/contracts',
    smoke: 'contracts.ts',
    expected: ['dist/arc56/', 'dist/arc32/', 'dist/teal/', 'dist/puya/'],
    forbid: ['Client', 'smart_contracts/', 'deploy/', 'scripts/', 'test/', '.ts'],
    files: ['dist'],
    noMain: true,
  },
  constants: {
    dir: 'projects/constants',
    name: '@kasakame/constants',
    smoke: 'constants.ts',
    expected: ['dist/', 'src/index.ts'],
    forbid: ['test/', 'scripts/'],
  },
  sdk: {
    dir: 'projects/sdk',
    name: '@kasakame/sdk',
    smoke: 'sdk.ts',
    expected: ['dist/'],
    forbid: ['src/', 'test/', 'scripts/'],
    specsVersion: true,
  },
  cli: {
    dir: 'projects/cli',
    name: '@kasakame/cli',
    smoke: 'cli.ts',
    expected: ['dist/'],
    forbid: ['src/', 'test/', 'scripts/', '.d.ts', '.map'],
  },
}

/** A resolved package check. */
export interface PackageTarget {
  /** Config key used on the command line. */
  alias: string
  /** Package expectations. */
  config: PackageCheck
  /** Absolute package directory. */
  dir: string
}

/**
 * Resolve a package alias, or the package in the current directory.
 *
 * @param alias Package config key, when given.
 * @returns The package alias, expectations, and directory.
 */
export function resolvePackage(alias?: string): PackageTarget {
  if (alias !== undefined) {
    const config = PACKAGE_CHECKS[alias]
    if (config === undefined) throw new Error(`unknown package ${alias}; expected one of ${Object.keys(PACKAGE_CHECKS).join(', ')}`)
    return { alias, config, dir: path.join(REPO_ROOT, config.dir) }
  }
  const packageJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as { name?: unknown }
  const entry = Object.entries(PACKAGE_CHECKS).find(([, config]) => config.name === packageJson.name)
  if (entry === undefined) throw new Error(`no tarball check for package ${String(packageJson.name)}`)
  return { alias: entry[0], config: entry[1], dir: process.cwd() }
}

/**
 * Resolve a package alias, exiting with an error when it is unknown.
 *
 * @param alias Package config key, when given.
 * @returns The resolved package.
 */
export function resolvePackageOrExit(alias?: string): PackageTarget {
  try {
    return resolvePackage(alias)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(2)
  }
}

/**
 * Pack a package into a destination directory.
 *
 * @param packageDir Package directory.
 * @param destination Directory that receives the tarball.
 * @returns The tarball path.
 */
export function packTarball(packageDir: string, destination: string): string {
  const output = execFileSync('npm', ['pack', '--pack-destination', destination, '--silent'], { cwd: packageDir, encoding: 'utf8' })
  const name = output.trim().split('\n').pop()
  if (!name) throw new Error('npm pack returned no tarball')
  return path.join(destination, name)
}

/**
 * The smoke entry for a package.
 *
 * @param config Package expectations.
 * @returns The absolute smoke script path.
 */
export function smokeEntry(config: PackageCheck): string {
  return path.join(REPO_ROOT, 'projects/utils/release/smoke', config.smoke)
}

/**
 * The contracts version the SDK was built against.
 *
 * @returns The contracts package version.
 */
export function contractsVersion(): string {
  const packageJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'projects/contracts/package.json'), 'utf8')) as { version?: unknown }
  if (typeof packageJson.version !== 'string') throw new Error('contracts package.json is missing version')
  return packageJson.version
}
