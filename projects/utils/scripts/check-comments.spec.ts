import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const execFileSyncMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => string>())
const readFileSyncMock = vi.hoisted(() => vi.fn<(file: string) => string>())
vi.mock('node:child_process', () => ({ execFileSync: execFileSyncMock }))
vi.mock('node:fs', () => ({ default: { readFileSync: readFileSyncMock }, readFileSync: readFileSyncMock }))

const { main } = await import('./check-comments.js')

const clean: Record<string, string> = {
  'a.ts': '// one line\nconst a = 1\n',
  'c.yaml': '# one line\nkey: value\n',
  'd.css': '/* one line */\n',
  'e.html': '<!-- one line -->\n',
  'f.jsonc': '// one line\n{}\n',
  'g.template': '# one line\n',
}

const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

function run(files: string[], contents: Record<string, string> = clean, args: string[] = []): void {
  execFileSyncMock.mockReturnValue(files.join('\0'))
  readFileSyncMock.mockImplementation((file: string) => contents[path.basename(file)] ?? '')
  main(args)
}

beforeEach(() => {
  execFileSyncMock.mockReset()
  readFileSyncMock.mockReset()
  log.mockClear()
  error.mockClear()
  process.exitCode = 0
})

afterEach(() => {
  process.exitCode = 0
})

describe('check-comments', () => {
  it('runs the built-in self-test', () => {
    main(['--self-test'])
    expect(log).toHaveBeenCalledWith('self-test ok')
  })

  it('checks every supported comment syntax and skips unrelated files', () => {
    run([
      'src/a.ts',
      'docs/c.yaml',
      'assets/d.css',
      'assets/e.html',
      'src/f.jsonc',
      'src/g.template',
      'README.md',
      'LICENSE',
      'node_modules/x.ts',
      'src/h.bin',
    ])
    expect(log).toHaveBeenCalledWith('comment-lint: 6 files clean')
  })

  it('reports a multi-line violation and sets the exit code', () => {
    run(['src/bad.ts'], { 'bad.ts': '// one\n// two\nconst a = 1\n' })
    expect(log).toHaveBeenCalledWith(expect.stringContaining('src/bad.ts:1  2 lines'))
    expect(error).toHaveBeenCalledWith(expect.stringContaining('comment-lint: 1 comment violations'))
    expect(process.exitCode).toBe(1)
  })

  it('reports a long single-line violation and truncates the text', () => {
    run(['src/long.ts'], { 'long.ts': `// ${'a'.repeat(201)}\n` })
    expect(log).toHaveBeenCalledWith(expect.stringContaining('204 chars'))
    expect(log).toHaveBeenCalledWith(expect.stringContaining('...'))
    expect(process.exitCode).toBe(1)
  })

  it('reports step narration', () => {
    run(['src/narration.ts'], { 'narration.ts': '// Now we connect\nconst a = 1\n' })
    expect(log).toHaveBeenCalledWith(expect.stringContaining('narration'))
    expect(error).toHaveBeenCalledWith(expect.stringContaining('1 comment violations'))
    expect(process.exitCode).toBe(1)
  })

  it('allows JSDoc and an exact narration label', () => {
    run(['src/ok.ts'], {
      'ok.ts':
        '/** Now we connect */\nexport const a = 1\n' +
        '// First pledge: pay + pledge + credit (3 outer) + the first-touch Registry check (1 inner).\nconst b = 2\n',
    })
    expect(log).toHaveBeenCalledWith('comment-lint: 1 files clean')
  })

  it('prints the area report', () => {
    run(
      ['src/a.ts', 'src/b.ts', 'docs/c.yaml', 'projects/contracts/x.ts'],
      {
        ...clean,
        'b.ts': '// one line\n',
        'x.ts': '// one line\n',
      },
      ['--report'],
    )
    expect(log).toHaveBeenCalledWith(expect.stringContaining('area'))
    expect(log).toHaveBeenCalledWith(expect.stringContaining('projects/contracts'))
  })

  it('filters to an explicit scope', () => {
    run(['src/a.ts', 'docs/c.yaml'], clean, ['./src/'])
    expect(log).toHaveBeenCalledWith('comment-lint: 1 files clean')
  })

  it('handles an empty report', () => {
    run([], clean, ['--report'])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('area'))
  })
})
