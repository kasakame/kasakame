import { afterEach, describe, expect, it, vi } from 'vitest'
import { retryTransient } from './retry.js'

function rateLimited(): Error {
  return Object.assign(new Error('too many requests'), { status: 429 })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('retryTransient', () => {
  it('retries a rate-limited read with backoff', async () => {
    vi.useFakeTimers()
    let attempts = 0
    const pending = retryTransient(() => {
      attempts += 1
      return attempts < 3 ? Promise.reject(rateLimited()) : Promise.resolve('ok')
    })
    await vi.runAllTimersAsync()

    await expect(pending).resolves.toBe('ok')
    expect(attempts).toBe(3)
  })

  it('gives up after the retry budget', async () => {
    vi.useFakeTimers()
    let attempts = 0
    const pending = retryTransient(() => {
      attempts += 1
      return Promise.reject(rateLimited())
    })
    const rejection = pending.catch((error: unknown) => error)
    await vi.runAllTimersAsync()
    await expect(rejection).resolves.toMatchObject({ message: 'too many requests' })

    expect(attempts).toBe(3)
  })

  it('retries a server error', async () => {
    vi.useFakeTimers()
    let attempts = 0
    const pending = retryTransient(() => {
      attempts += 1
      return attempts < 2 ? Promise.reject(Object.assign(new Error('server error'), { status: 503 })) : Promise.resolve('ok')
    })
    await vi.runAllTimersAsync()

    await expect(pending).resolves.toBe('ok')
    expect(attempts).toBe(2)
  })

  it('does not retry other failures', async () => {
    let attempts = 0
    await expect(
      retryTransient(() => {
        attempts += 1
        return Promise.reject(new Error('offline'))
      }),
    ).rejects.toThrow('offline')

    expect(attempts).toBe(1)
  })
})
