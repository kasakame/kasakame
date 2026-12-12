/* eslint-disable @typescript-eslint/no-unsafe-assignment -- objectContaining matchers are untyped */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const execFileSyncMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => string>())
vi.mock('node:child_process', () => ({ execFileSync: execFileSyncMock }))

const { errorMessage, fail, graphql, runGh } = await import('./gh.js')

beforeEach(() => {
  execFileSyncMock.mockReset()
})

describe('errorMessage', () => {
  it('reads a string stderr', () => {
    expect(errorMessage({ stderr: '  bad gh  ' })).toBe('bad gh')
  })

  it('reads a buffer stderr', () => {
    expect(errorMessage({ stderr: Buffer.from('bad gh\n') })).toBe('bad gh')
  })

  it('falls back to the error message', () => {
    expect(errorMessage({ stderr: 1 })).toBe('[object Object]')
    expect(errorMessage(new Error('boom'))).toBe('boom')
    expect(errorMessage('oops')).toBe('oops')
  })

  it('falls back when stderr is empty', () => {
    expect(errorMessage(Object.assign(new Error('boom'), { stderr: '  ' }))).toBe('boom')
    expect(errorMessage(Object.assign(new Error('boom'), { stderr: Buffer.from('') }))).toBe('boom')
  })
})

describe('runGh', () => {
  it('runs gh and trims stdout', () => {
    execFileSyncMock.mockReturnValue('  data \n')
    expect(runGh(['api', 'graphql'], 'token')).toBe('data')
    expect(execFileSyncMock).toHaveBeenCalledWith(
      'gh',
      ['api', 'graphql'],
      expect.objectContaining({ env: expect.objectContaining({ GH_TOKEN: 'token' }) }),
    )
  })

  it('keeps the process environment without a token', () => {
    execFileSyncMock.mockReturnValue('ok')
    expect(runGh(['status'])).toBe('ok')
    expect(execFileSyncMock).toHaveBeenCalledWith('gh', ['status'], expect.objectContaining({ env: process.env }))
  })

  it('wraps a gh failure', () => {
    execFileSyncMock.mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- gh errors carry stderr on a plain object
      throw { stderr: 'auth failed' }
    })
    expect(() => runGh(['status'])).toThrow('auth failed')
  })
})

describe('graphql', () => {
  it('returns the data object', () => {
    execFileSyncMock.mockReturnValue(JSON.stringify({ data: { viewer: 'me' } }))
    expect(graphql('query { viewer }')).toStrictEqual({ viewer: 'me' })
  })

  it('joins GraphQL errors', () => {
    execFileSyncMock.mockReturnValue(JSON.stringify({ errors: [{ message: 'one' }, { message: 'two' }] }))
    expect(() => graphql('query')).toThrow('one; two')
  })

  it('rejects an empty envelope', () => {
    execFileSyncMock.mockReturnValue('{}')
    expect(() => graphql('query')).toThrow('GitHub returned no data')
  })
})

describe('fail', () => {
  it('prints the error and exits', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`exit ${String(code)}`)
    })
    expect(() => fail('broken')).toThrow('exit 1')
    expect(error).toHaveBeenCalledWith('error: broken')
    exit.mockRestore()
    error.mockRestore()
  })
})
