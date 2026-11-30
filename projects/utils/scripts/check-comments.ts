import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

type BlockKind = 'line' | 'block' | 'jsdoc' | 'hash' | 'css' | 'html'

interface CommentBlock {
  kind: BlockKind
  line: number
  lines: number
  text: string
  proseViolation: boolean
  violation: boolean
  longLine: number | null
  longLength: number
}

interface FileStats {
  commentLines: number
  files: number
  lines: number
  longLines: number
  multiBlocks: number
  multiLines: number
  violations: number
}

interface CommentViolation {
  file: string
  block: CommentBlock
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

const SKIP_EXT = /\.(?:md|markdown|txt|map|lock|png|jpe?g|gif|ico|webp|svg|woff2?|ttf|otf|eot|pdf|zip|gz|tgz|wasm|mp4|mov)$/iu
const SKIP_NAME = /(?:^|\/)(?:LICENSE|COPYING|robots\.txt)$/iu
const GENERATED = /(?:^|\/)(?:node_modules|dist|artifacts|generated|coverage|\.git)\//u
const SLASH = /\.(?:[cm]?[jt]sx?|jsonc)$/iu
const HASH = /\.(?:ya?ml|toml|py|sh|bash)$/iu
const HASH_NAME = /(?:^|\/)(?:\.gitignore|\.gitattributes|\.env(?:\..*)?|\.npmrc|\.editorconfig)$/iu
const TEMPLATE = /\.template$/iu
const LINE_DIRECTIVE = /^\/\/\s*(?:eslint|prettier|@ts-|#\s*sourceMappingURL|comment-lint-ignore)/iu
const HASH_DIRECTIVE = /^#\s*(?:shellcheck|actionlint|yaml-language-server|renovate:|prettier-ignore|comment-lint-ignore|noqa)/iu
const HASH_CONFIG = /^#\s*[A-Z][A-Z0-9_]*\s*=/u
const MAX_COMMENT_LENGTH = 200

function isSlash(file: string): boolean {
  return SLASH.test(file)
}

function isHash(file: string): boolean {
  return HASH.test(file) || HASH_NAME.test(file) || TEMPLATE.test(file)
}

function isInScope(file: string, scopes: string[]): boolean {
  if (!scopes.length) return true
  return scopes.some((scope) => file === scope || file.startsWith(`${scope}/`))
}

function isTrackedSource(file: string, scopes: string[]): boolean {
  return (
    !SKIP_EXT.test(file) &&
    !SKIP_NAME.test(file) &&
    !GENERATED.test(file) &&
    isInScope(file, scopes) &&
    (isSlash(file) || isHash(file) || /\.(?:css|html)$/iu.test(file))
  )
}

function jsdocDescriptionLines(raw: string[]): number {
  const body = raw
    .join('\n')
    .replace(/^\s*\/\*\*/u, '')
    .replace(/\*\/\s*$/u, '')
  const lines = body
    .split('\n')
    .map((line) => line.replace(/^\s*\*?\s?/u, '').trimEnd())
    .filter((line) => line.length > 0)
  const firstTag = lines.findIndex((line) => /^@\w/u.test(line))
  return firstTag === -1 ? lines.length : firstTag
}

function widestLine(raw: string[], startLine: number): { line: number | null; length: number } {
  let line: number | null = null
  let length = 0
  for (const [index, value] of raw.entries()) {
    const size = value.length
    if (size > length && size > MAX_COMMENT_LENGTH) {
      line = startLine + index
      length = size
    }
  }
  return { line, length }
}

function lineBlock(parts: string[], rawParts: string[], start: number): CommentBlock {
  const prose = parts.filter((part) => !LINE_DIRECTIVE.test(part))
  const proseViolation = prose.length > 1
  const widest = widestLine(rawParts, start + 1)
  return {
    kind: 'line',
    line: start + 1,
    lines: parts.length,
    text: parts[0] as string,
    proseViolation,
    violation: proseViolation || widest.line !== null,
    longLine: widest.line,
    longLength: widest.length,
  }
}

function delimitedBlock(raw: string[], start: number, kind: BlockKind, proseViolation: boolean): CommentBlock {
  const widest = widestLine(raw, start + 1)
  return {
    kind,
    line: start + 1,
    lines: raw.length,
    text: (raw[0] as string).trimStart(),
    proseViolation,
    violation: proseViolation || widest.line !== null,
    longLine: widest.line,
    longLength: widest.length,
  }
}

function scanLineRun(lines: string[], start: number): { block: CommentBlock; next: number } {
  const parts: string[] = []
  const rawParts: string[] = []
  let index = start
  while (index < lines.length) {
    const full = lines[index] as string
    const next = full.trimStart()
    if (!next.startsWith('//')) break
    parts.push(next)
    rawParts.push(full)
    index += 1
  }
  return { block: lineBlock(parts, rawParts, start), next: index }
}

function scanDelimitedRun(lines: string[], start: number): { block: CommentBlock; next: number } | undefined {
  const trimmed = (lines[start] as string).trimStart()
  if (!trimmed.startsWith('/*')) return undefined
  const isJsdoc = trimmed.startsWith('/**')
  const raw: string[] = [lines[start] as string]
  const rest = trimmed.slice(2)
  let index = start + 1
  if (!rest.includes('*/')) {
    while (index < lines.length) {
      const current = lines[index] as string
      raw.push(current)
      index += 1
      if (current.includes('*/')) break
    }
  }
  const proseViolation = isJsdoc ? jsdocDescriptionLines(raw) > 1 : raw.length > 1
  return { block: delimitedBlock(raw, start, isJsdoc ? 'jsdoc' : 'block', proseViolation), next: index }
}

function scanSlash(source: string): CommentBlock[] {
  const lines = source.split('\n')
  const blocks: CommentBlock[] = []
  let index = 0
  while (index < lines.length) {
    const trimmed = (lines[index] as string).trimStart()
    if (trimmed.startsWith('//')) {
      const run = scanLineRun(lines, index)
      blocks.push(run.block)
      index = run.next
      continue
    }
    const run = scanDelimitedRun(lines, index)
    if (run !== undefined) {
      blocks.push(run.block)
      index = run.next
      continue
    }
    index += 1
  }
  return blocks
}

function scanHash(source: string): CommentBlock[] {
  const lines = source.split('\n')
  const blocks: CommentBlock[] = []
  let index = 0
  while (index < lines.length) {
    const trimmed = (lines[index] as string).trimStart()
    if (trimmed.startsWith('#') && !trimmed.startsWith('#!')) {
      const start = index
      const parts: string[] = []
      const rawParts: string[] = []
      while (index < lines.length) {
        const full = lines[index] as string
        const next = full.trimStart()
        if (!next.startsWith('#') || next.startsWith('#!')) break
        parts.push(next)
        rawParts.push(full)
        index += 1
      }
      const prose = parts.filter((part) => !HASH_DIRECTIVE.test(part) && !HASH_CONFIG.test(part))
      const proseViolation = prose.length > 1
      const widest = widestLine(rawParts, start + 1)
      blocks.push({
        kind: 'hash',
        line: start + 1,
        lines: parts.length,
        text: parts[0] as string,
        proseViolation,
        violation: proseViolation || widest.line !== null,
        longLine: widest.line,
        longLength: widest.length,
      })
      continue
    }
    index += 1
  }
  return blocks
}

function scanDelimited(source: string, pattern: RegExp, kind: BlockKind): CommentBlock[] {
  const blocks: CommentBlock[] = []
  for (const match of source.matchAll(pattern)) {
    const start = match.index
    const [text] = match
    const line = source.slice(0, start).split('\n').length
    const raw = text.split('\n')
    const lines = raw.length
    const widest = widestLine(raw, line)
    blocks.push({
      kind,
      line,
      lines,
      text,
      proseViolation: lines > 1,
      violation: lines > 1 || widest.line !== null,
      longLine: widest.line,
      longLength: widest.length,
    })
  }
  return blocks
}

function scanSource(file: string, source: string): CommentBlock[] {
  if (isHash(file)) return scanHash(source)
  if (/\.css$/iu.test(file)) return scanDelimited(source, /\/\*[\s\S]*?\*\//gu, 'css')
  if (/\.html$/iu.test(file)) return scanDelimited(source, /<!--[\s\S]*?-->/gu, 'html')
  return scanSlash(source)
}

function areaOf(file: string): string {
  const parts = file.split('/')
  if (parts[0] === 'projects' && parts.length > 2) return `projects/${parts[1] as string}`
  return parts[0] as string
}

function formatTable(rows: Map<string, FileStats>): void {
  const header = ['area', 'files', 'lines', 'comment', 'share', 'blocks>1', 'lines', 'long', 'violations']
  const table = [...rows.entries()]
    .sort((a, b) => b[1].lines - a[1].lines)
    .map(([area, stats]) => [
      area,
      String(stats.files),
      String(stats.lines),
      String(stats.commentLines),
      `${((100 * stats.commentLines) / Math.max(stats.lines, 1)).toFixed(1)}%`,
      String(stats.multiBlocks),
      String(stats.multiLines),
      String(stats.longLines),
      String(stats.violations),
    ])
  const widths = header.map((cell, column) => Math.max(cell.length, ...table.map((row) => (row[column] as string).length)))
  const print = (row: string[]): void => {
    console.log(row.map((cell, column) => cell.padEnd(widths[column] as number)).join('  '))
  }
  print(header)
  for (const row of table) print(row)
}

function selfTestRun(): void {
  const cases: [string, string, number][] = [
    ['x.ts', '// one\n// two\nexport const a = 1\n', 1],
    ['x.ts', '// one line\nexport const a = 1\n', 0],
    ['x.ts', '/**\n * one\n * two\n */\nexport const a = 1\n', 1],
    ['x.ts', '/**\n * one\n *\n * @param a thing\n * @returns value\n */\nexport function f(a: number): number {\n  return a\n}\n', 0],
    ['x.ts', '/*\n * one\n * two\n */\nexport const a = 1\n', 1],
    ['x.ts', '/* one */\nexport const a = 1\n', 0],
    ['x.yaml', '# one\n# two\nkey: value\n', 1],
    ['x.yaml', '# one\nkey: value\n', 0],
    ['x.template', '# optional accounts:\n# A_MNEMONIC=\n# B_MNEMONIC=\n', 0],
    ['x.sh', '#!/bin/sh\n# one\nexport X=1\n', 0],
    ['x.ts', '// eslint-disable-next-line no-console\nconst a = 1\n', 0],
    ['x.ts', '// one\n// eslint-disable-next-line no-console\n', 0],
    ['x.yaml', '# one\n# A_MNEMONIC=\n', 0],
    ['x.css', '/*\n one\n two\n */\n', 1],
    ['x.html', '<!--\n one\n two\n -->\n', 1],
    ['x.ts', `// ${'a'.repeat(197)}\nexport const a = 1\n`, 0],
    ['x.ts', `// ${'a'.repeat(198)}\nexport const a = 1\n`, 1],
    ['x.ts', `/**\n * one\n *\n * @param a ${'a'.repeat(190)}\n */\nexport function f(a: number): number {\n  return a\n}\n`, 1],
  ]
  for (const [file, source, expected] of cases) {
    const actual = scanSource(file, source).filter((block) => block.violation).length
    assert.equal(actual, expected, `${file}: ${JSON.stringify(source)}`)
  }
  console.log('self-test ok')
}

function recordFile(stats: Map<string, FileStats>, violations: CommentViolation[], file: string, source: string): void {
  const blocks = scanSource(file, source)
  const area = areaOf(file)
  const entry = stats.get(area) ?? {
    commentLines: 0,
    files: 0,
    lines: 0,
    longLines: 0,
    multiBlocks: 0,
    multiLines: 0,
    violations: 0,
  }
  entry.files += 1
  entry.lines += source.split('\n').length
  for (const block of blocks) {
    entry.commentLines += block.lines
    if (block.lines > 1) {
      entry.multiBlocks += 1
      entry.multiLines += block.lines
    }
    if (block.longLine !== null) entry.longLines += 1
    if (block.violation) {
      entry.violations += 1
      violations.push({ file, block })
    }
  }
  stats.set(area, entry)
}

/**
 * Run the comment lint or its self-test.
 *
 * @param rawArgs CLI arguments.
 */
export function main(rawArgs: string[] = process.argv.slice(2)): void {
  const report = rawArgs.includes('--report')
  const selfTest = rawArgs.includes('--self-test')
  const scopes = rawArgs
    .filter((arg) => !arg.startsWith('--'))
    .map((arg) => arg.replace(/^\.\//u, '').replace(/\/$/u, ''))
    .map((arg) => arg.split(path.sep).join('/'))
  if (selfTest) {
    selfTestRun()
    return
  }
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .filter((file) => isTrackedSource(file, scopes))
  const stats = new Map<string, FileStats>()
  const violations: CommentViolation[] = []
  for (const file of files) {
    recordFile(stats, violations, file, fs.readFileSync(path.join(root, file), 'utf8'))
  }
  if (report) {
    formatTable(stats)
    return
  }
  if (violations.length === 0) {
    console.log(`comment-lint: ${String(files.length)} files clean`)
    return
  }
  for (const { file, block } of violations) {
    const reasons: string[] = []
    if (block.proseViolation) reasons.push(`${String(block.lines)} lines`)
    if (block.longLine !== null) reasons.push(`${String(block.longLength)} chars`)
    const text = block.text.length > 100 ? `${block.text.slice(0, 97)}...` : block.text
    console.log(`${file}:${String(block.longLine ?? block.line)}  ${reasons.join(', ')}  ${text}`)
  }
  console.error(
    `\ncomment-lint: ${String(violations.length)} comment violations; keep prose to one line and ${String(MAX_COMMENT_LENGTH)} characters`,
  )
  process.exitCode = 1
}

/* v8 ignore next - CLI entry guard; tests call main directly. */
if (process.argv[1] === fileURLToPath(import.meta.url)) main()
