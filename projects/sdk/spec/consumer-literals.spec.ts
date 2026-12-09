/* eslint-disable vitest/no-conditional-tests -- the walker and AST visitor branch on entry and node kinds; the spec asserts one invariant. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  CONTRACT_CODES,
  LOOKUP_CODES,
  NETWORK_CODES,
  REGISTRY_CODES,
  SESSION_CODES,
  STATE_CODES,
  VALIDATION_CODES,
  WALLET_CODES,
} from '../src/index.js'

const REPO = fileURLToPath(new URL('../../..', import.meta.url))
const CONSUMER_ROOTS = ['projects/frontend/src', 'projects/cli/src']
const CODE_SET = new Set<string>([
  ...Object.values(CONTRACT_CODES),
  ...Object.values(VALIDATION_CODES),
  ...Object.values(LOOKUP_CODES),
  ...Object.values(STATE_CODES),
  ...Object.values(REGISTRY_CODES),
  ...Object.values(WALLET_CODES),
  ...Object.values(SESSION_CODES),
  ...Object.values(NETWORK_CODES),
])

/**
 * Yield every production TypeScript source under a directory.
 *
 * @param dir The directory to walk.
 * @yields {string} The source file paths.
 */
function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* sourceFiles(path)
    else if (/\.(?:ts|tsx)$/u.test(entry.name) && !/\.spec\.tsx?$/u.test(entry.name)) yield path
  }
}

/**
 * List the string literals in one consumer file that match an SDK error code.
 *
 * @param file The source file to parse.
 * @returns The `file:line code` violations.
 */
function violationsIn(file: string): string[] {
  const source = readFileSync(file, 'utf8')
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  const found: string[] = []
  function visit(node: ts.Node): void {
    if (ts.isStringLiteralLike(node) && CODE_SET.has(node.text)) {
      const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
      found.push(`${relative(REPO, file)}:${String(line + 1)} ${node.text}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return found
}

describe('consumer source', () => {
  it('compares SDK error codes through the exported maps, not string literals', () => {
    const violations = CONSUMER_ROOTS.flatMap((root) => [...sourceFiles(join(REPO, root))].flatMap(violationsIn)).sort()
    expect(violations).toStrictEqual([])
  })
})
