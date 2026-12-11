import { afterEach, describe, expect, it, vi } from 'vitest'
import { runScript } from './run-script'

describe('runScript', () => {
  afterEach(() => {
    process.exitCode = undefined
    vi.restoreAllMocks()
  })

  it('resolves without touching the exit code when the script succeeds', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const main = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)

    await expect(runScript('seed', main)).resolves.toBeUndefined()
    expect(main).toHaveBeenCalledOnce()
    expect(error).not.toHaveBeenCalled()
    expect(process.exitCode).toBeUndefined()
  })

  it('logs the script name and sets a non-zero exit code when it fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failure = new Error('offline')
    const main = vi.fn<() => Promise<void>>().mockRejectedValue(failure)

    await expect(runScript('seed', main)).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledWith('seed failed:', failure)
    expect(process.exitCode).toBe(1)
  })
})
