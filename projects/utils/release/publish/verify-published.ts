import { execFileSync } from 'node:child_process'
import process from 'node:process'

const [name, version] = process.argv.slice(2)
if (!name || !version) {
  console.error('usage: node projects/utils/release/publish/verify-published.ts <package> <version>')
  process.exit(2)
}

const attempts = 40
const delayMs = 15_000
const target = `${name}@${version}`

/**
 * Whether the exact version is visible; an empty or different `npm view` result is not proof.
 *
 * @returns True when npm reports the released version.
 */
function isVisible(): boolean {
  try {
    return execFileSync('npm', ['view', target, 'version'], { encoding: 'utf8' }).trim() === version
  } catch {
    return false
  }
}

for (let attempt = 1; attempt <= attempts; attempt += 1) {
  if (isVisible()) {
    console.log(`${target} is visible (attempt ${String(attempt)}/${String(attempts)})`)
    process.exit(0)
  }
  console.log(`${target} not visible yet (attempt ${String(attempt)}/${String(attempts)}); waiting`)
  if (attempt < attempts) {
    await new Promise((resolve) => {
      setTimeout(resolve, delayMs)
    })
  }
}

console.error(`${target} did not appear in the registry after 10 minutes`)
process.exit(1)
