import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

const [packageDirArg, smokeScriptArg, ...verifyArgs] = process.argv.slice(2)
if (!packageDirArg || !smokeScriptArg) {
  console.error('usage: node projects/utils/release/check-tarball.ts <package-dir> <smoke-script> [expected...] [--forbid <text>]')
  process.exit(2)
}

const packageDir = path.resolve(packageDirArg)
const smokeScript = path.resolve(smokeScriptArg)
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kasakame-pack-check-'))
try {
  const packed = execFileSync('npm', ['pack', '--pack-destination', tempDir, '--silent'], { cwd: packageDir, encoding: 'utf8' })
  const tarballName = packed.trim().split('\n').pop()
  if (!tarballName) throw new Error('npm pack returned no tarball')
  const tarball = path.join(tempDir, tarballName)

  execFileSync(process.execPath, [path.join(import.meta.dirname, 'verify-tarball.ts'), tarball, packageDir, ...verifyArgs], {
    stdio: 'inherit',
  })
  execFileSync(process.execPath, [path.join(import.meta.dirname, 'pack-smoke.ts'), packageDir, smokeScript, '--tarball', tarball], {
    stdio: 'inherit',
  })
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true })
}
