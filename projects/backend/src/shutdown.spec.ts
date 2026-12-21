import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createShutdown } from './shutdown.ts'

function shutdownStub(options: { stopWatcher?: () => Promise<void> } = {}): {
  shutdown: (signal: 'SIGTERM' | 'SIGINT') => Promise<void>
  order: string[]
  info: ReturnType<typeof vi.fn<(context: { signal: string }, message: string) => void>>
  error: ReturnType<typeof vi.fn<(context: Record<string, unknown>, message: string) => void>>
  close: ReturnType<typeof vi.fn<() => Promise<void>>>
  closePool: ReturnType<typeof vi.fn<() => Promise<void>>>
  closeIdleConnections: ReturnType<typeof vi.fn<() => void>>
  setExitCode: ReturnType<typeof vi.fn<(code: number) => void>>
  forceExit: ReturnType<typeof vi.fn<(code: number) => void>>
} {
  const order: string[] = []
  const info = vi.fn<(context: { signal: string }, message: string) => void>()
  const error = vi.fn<(context: Record<string, unknown>, message: string) => void>()
  const close = vi.fn<() => Promise<void>>(() => {
    order.push('fastify')
    return Promise.resolve()
  })
  const closePool = vi.fn<() => Promise<void>>(() => {
    order.push('postgres')
    return Promise.resolve()
  })
  const closeIdleConnections = vi.fn<() => void>()
  const setExitCode = vi.fn<(code: number) => void>()
  const forceExit = vi.fn<(code: number) => void>()
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- fake Fastify app for shutdown tests
  const app = { close, log: { info, error } } as unknown as Pick<FastifyInstance, 'close' | 'log'>
  const shutdown = createShutdown({
    app,
    closePool,
    closeIdleConnections,
    ...(options.stopWatcher === undefined ? {} : { stopWatcher: options.stopWatcher }),
    setExitCode,
    forceExit,
  })
  return { shutdown, order, info, error, close, closePool, closeIdleConnections, setExitCode, forceExit }
}

describe('createShutdown', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('stops the watcher before draining Fastify and records watcher failures', async () => {
    const order: string[] = []
    const stopWatcher = vi.fn<() => Promise<void>>(() => {
      order.push('watcher')
      return Promise.resolve()
    })
    const stub = shutdownStub({ stopWatcher })
    stub.close.mockImplementationOnce(() => {
      order.push('fastify')
      return Promise.resolve()
    })
    stub.closePool.mockImplementationOnce(() => {
      order.push('postgres')
      return Promise.resolve()
    })

    await stub.shutdown('SIGTERM')

    expect(order).toStrictEqual(['watcher', 'fastify', 'postgres'])
    expect(stopWatcher).toHaveBeenCalledTimes(1)

    const watcherError = new Error('watcher failed')
    const failing = shutdownStub({ stopWatcher: vi.fn<() => Promise<void>>().mockRejectedValue(watcherError) })
    await failing.shutdown('SIGTERM')
    expect(failing.error).toHaveBeenCalledWith({ err: watcherError }, 'catalog watcher shutdown failed')
    expect(failing.setExitCode).toHaveBeenCalledWith(1)
    expect(failing.close).toHaveBeenCalledTimes(1)
  })

  it('drains Fastify before closing Postgres once', async () => {
    vi.useFakeTimers()
    const stub = shutdownStub()

    await stub.shutdown('SIGTERM')
    await stub.shutdown('SIGINT')
    await vi.advanceTimersByTimeAsync(10_000)

    expect(stub.order).toStrictEqual(['fastify', 'postgres'])
    expect(stub.close).toHaveBeenCalledTimes(1)
    expect(stub.closePool).toHaveBeenCalledTimes(1)
    expect(stub.info).toHaveBeenCalledWith({ signal: 'SIGTERM' }, 'shutting down')
    expect(stub.setExitCode).not.toHaveBeenCalled()
    expect(stub.forceExit).not.toHaveBeenCalled()
  })

  it('reaps idle keepalive sockets until drain finishes and clears the interval', async () => {
    vi.useFakeTimers()
    let resolveClose: (() => void) | undefined
    const stub = shutdownStub()
    stub.close.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveClose = resolve
        }),
    )

    const pending = stub.shutdown('SIGTERM')
    await vi.advanceTimersByTimeAsync(50)
    expect(stub.closeIdleConnections).toHaveBeenCalledTimes(1)
    resolveClose?.()
    await pending
    expect(vi.getTimerCount()).toBe(0)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(stub.closeIdleConnections).toHaveBeenCalledTimes(1)
  })

  it('records failures and still closes Postgres', async () => {
    const stub = shutdownStub()
    const fastifyError = new Error('fastify failed')
    const postgresError = new Error('postgres failed')
    stub.close.mockImplementationOnce(() => {
      stub.order.push('fastify')
      return Promise.reject(fastifyError)
    })
    stub.closePool.mockImplementationOnce(() => {
      stub.order.push('postgres')
      return Promise.reject(postgresError)
    })

    await stub.shutdown('SIGINT')

    expect(stub.order).toStrictEqual(['fastify', 'postgres'])
    expect(stub.error).toHaveBeenCalledWith({ err: fastifyError }, 'fastify shutdown failed')
    expect(stub.error).toHaveBeenCalledWith({ err: postgresError }, 'postgres shutdown failed')
    expect(stub.setExitCode).toHaveBeenCalledTimes(2)
    expect(stub.setExitCode).toHaveBeenCalledWith(1)
    expect(stub.forceExit).not.toHaveBeenCalled()
  })

  it('closes Postgres and forces exit when Fastify drain times out', async () => {
    vi.useFakeTimers()
    const stub = shutdownStub()
    stub.close.mockImplementationOnce(() => new Promise<void>(() => {}))

    const pending = stub.shutdown('SIGTERM')
    await vi.advanceTimersByTimeAsync(4_999)
    expect(stub.closePool).not.toHaveBeenCalled()
    expect(stub.forceExit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(stub.error).toHaveBeenCalledWith({ timeoutMs: 5_000 }, 'fastify shutdown timed out')
    expect(stub.closePool).toHaveBeenCalledTimes(1)
    expect(stub.forceExit).toHaveBeenCalledWith(1)
    await pending
    expect(stub.forceExit).toHaveBeenCalledTimes(1)
    expect(stub.setExitCode).not.toHaveBeenCalled()
  })

  it('forces exit at the hard deadline when Postgres close hangs', async () => {
    vi.useFakeTimers()
    let resolvePool: (() => void) | undefined
    const stub = shutdownStub()
    stub.close.mockImplementationOnce(() => new Promise<void>(() => {}))
    stub.closePool.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolvePool = resolve
        }),
    )

    const pending = stub.shutdown('SIGTERM')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(stub.error).toHaveBeenCalledWith({ timeoutMs: 5_000 }, 'fastify shutdown timed out')
    expect(stub.forceExit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5_000)

    expect(stub.error).toHaveBeenCalledWith({ signal: 'SIGTERM', timeoutMs: 10_000 }, 'shutdown timed out; forcing exit')
    expect(stub.forceExit).toHaveBeenCalledTimes(1)
    expect(stub.forceExit).toHaveBeenCalledWith(1)

    resolvePool?.()
    await pending
    expect(stub.forceExit).toHaveBeenCalledTimes(1)
    expect(stub.setExitCode).not.toHaveBeenCalled()
  })
})
