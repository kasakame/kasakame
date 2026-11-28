import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { packTarball, resolvePackageOrExit } from './packages.ts'

const [packageArg] = process.argv.slice(2)
const { alias, dir: packageDir } = resolvePackageOrExit(packageArg)
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kasakame-pack-check-'))

try {
  const tarball = packTarball(packageDir, tempDir)
  execFileSync(process.execPath, [path.join(import.meta.dirname, 'verify-tarball.ts'), alias, tarball], { stdio: 'inherit' })
  execFileSync(process.execPath, [path.join(import.meta.dirname, 'pack-smoke.ts'), alias, tarball], { stdio: 'inherit' })
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true })
}
