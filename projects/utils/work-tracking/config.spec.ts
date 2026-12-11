/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/strict-void-return -- table-driven config mutations */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import config from './config.json'

const readFileSyncMock = vi.hoisted(() => vi.fn<(file: string) => string>())

vi.mock('node:fs', () => ({ readFileSync: readFileSyncMock }))

const { loadWorkTracking, parseWorkTracking } = await import('./config.js')

const valid = structuredClone(config)

function invalid(mutate: (value: Record<string, any>) => void): string {
  const value = structuredClone(valid) as Record<string, any>
  mutate(value)
  return JSON.stringify(value)
}

beforeEach(() => {
  readFileSyncMock.mockReset()
})

describe('parseWorkTracking', () => {
  it('accepts the committed config', () => {
    expect(parseWorkTracking(JSON.stringify(valid))).toStrictEqual(valid)
  })

  it.each([
    ['null', 'null'],
    ['an array', '[]'],
    ['an empty object', '{}'],
    ['a wrong schema version', invalid((value) => (value.schemaVersion = 2))],
    ['an empty lastVerified', invalid((value) => (value.lastVerified = ''))],
    ['an empty org', invalid((value) => (value.org = ''))],
    ['an empty repo', invalid((value) => (value.repo = ''))],
    ['a null project', invalid((value) => (value.project = null))],
    ['an empty project owner', invalid((value) => (value.project.owner = ''))],
    ['an empty project title', invalid((value) => (value.project.title = ''))],
    ['a non-numeric project number', invalid((value) => (value.project.number = '1'))],
    ['an empty project id', invalid((value) => (value.project.id = ''))],
    ['a null status field', invalid((value) => (value.project.statusField = null))],
    ['an empty status id', invalid((value) => (value.project.statusField.id = ''))],
    ['null status options', invalid((value) => (value.project.statusField.options = null))],
    ['an empty Todo option', invalid((value) => (value.project.statusField.options.Todo = ''))],
    ['an empty In Progress option', invalid((value) => (value.project.statusField.options['In Progress'] = ''))],
    ['an empty Done option', invalid((value) => (value.project.statusField.options.Done = ''))],
    ['null issue fields', invalid((value) => (value.issueFields = null))],
    ['a null Component', invalid((value) => (value.issueFields.Component = null))],
    ['a null Priority', invalid((value) => (value.issueFields.Priority = null))],
    ['a null Effort', invalid((value) => (value.issueFields.Effort = null))],
    ['an empty field id', invalid((value) => (value.issueFields.Component.id = ''))],
    ['null field options', invalid((value) => (value.issueFields.Component.options = null))],
    ['an empty option value', invalid((value) => (value.issueFields.Component.options.Todo = ''))],
    ['a non-map components value', invalid((value) => (value.components = []))],
    ['a non-numeric component', invalid((value) => (value.components.contracts = '37'))],
  ])('rejects %s', (_name, raw) => {
    expect(() => parseWorkTracking(raw)).toThrow('does not match the work-tracking schema')
  })

  it('rejects invalid JSON', () => {
    expect(() => parseWorkTracking('{')).toThrow('cannot parse')
  })

  it('stringifies a non-Error parse failure', () => {
    const parse = vi.spyOn(JSON, 'parse').mockImplementationOnce(() => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- exercise the non-Error fallback
      throw 'bad'
    })
    expect(() => parseWorkTracking('{}')).toThrow('cannot parse')
    parse.mockRestore()
  })
})

describe('loadWorkTracking', () => {
  it('reads and parses the committed file', () => {
    readFileSyncMock.mockReturnValue(JSON.stringify(valid))
    expect(loadWorkTracking().org).toBe(valid.org)
  })

  it('reports a read failure', () => {
    readFileSyncMock.mockImplementation(() => {
      throw new Error('EACCES')
    })
    expect(() => loadWorkTracking()).toThrow('cannot read')
  })

  it('stringifies a non-Error read failure', () => {
    readFileSyncMock.mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- exercise the non-Error fallback
      throw 'missing'
    })
    expect(() => loadWorkTracking()).toThrow('cannot read')
  })

  it('reports a parse failure', () => {
    readFileSyncMock.mockReturnValue('{')
    expect(() => loadWorkTracking()).toThrow('cannot parse')
  })

  it('reports a schema failure', () => {
    readFileSyncMock.mockReturnValue('{}')
    expect(() => loadWorkTracking()).toThrow('does not match the work-tracking schema')
  })
})
