import fs from 'node:fs'
import path from 'node:path'

const kinds = [
  { name: 'arc56', suffix: '.arc56.json' },
  { name: 'arc32', suffix: '.arc32.json' },
  { name: 'teal', suffix: '.teal' },
  { name: 'puya', suffix: '.puya.map' },
]

/**
 * Stage the compiled artifacts into the npm package layout on `prepack`; `dist` is generated, never committed.
 *
 * @param projectDir The contracts project root.
 * @returns The number of staged artifacts.
 */
export function stagePackage(projectDir: string): number {
  const artifactsDir = path.join(projectDir, 'smart_contracts', 'artifacts')
  const distDir = path.join(projectDir, 'dist')

  if (!fs.existsSync(artifactsDir)) {
    throw new Error(`no compiled artifacts at ${artifactsDir} - run npm run build first`)
  }

  fs.rmSync(distDir, { recursive: true, force: true })

  let staged = 0
  for (const entry of fs.readdirSync(artifactsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const appDir = path.join(artifactsDir, entry.name)
    for (const file of fs.readdirSync(appDir, { withFileTypes: true })) {
      if (!file.isFile()) continue
      const kind = kinds.find((candidate) => file.name.endsWith(candidate.suffix))
      if (kind === undefined) continue
      const targetDir = path.join(distDir, kind.name, entry.name)
      fs.mkdirSync(targetDir, { recursive: true })
      fs.copyFileSync(path.join(appDir, file.name), path.join(targetDir, file.name))
      staged += 1
    }
  }

  if (staged === 0) {
    throw new Error(`no packageable artifacts found under ${artifactsDir}`)
  }

  console.error(`staged ${String(staged)} artifacts into ${path.relative(projectDir, distDir)}`)
  return staged
}

// CLI entry for `prepack`; tests import the function without staging.
if (path.resolve(process.argv[1] ?? '') === import.meta.filename) {
  stagePackage(path.resolve(import.meta.dirname, '../..'))
}
