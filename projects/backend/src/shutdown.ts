import type { FastifyInstance } from 'fastify'

// Leave time to close Postgres before the hard shutdown deadline.
const FASTIFY_CLOSE_TIMEOUT_MS = 5_000
const SHUTDOWN_TIMEOUT_MS = 10_000
const IDLE_CONNECTION_CLOSE_INTERVAL_MS = 50
const FAILURE_EXIT_CODE = 1

interface ShutdownDeps {
  app: Pick<FastifyInstance, 'close' | 'log'>
  closePool: () => Promise<void>
  closeIdleConnections: () => void
  stopWatcher?: () => Promise<void>
  setExitCode: (code: number) => void
  forceExit: (code: number) => void
}

/**
 * Build a single-flight signal handler that drains Fastify and Postgres within bounded deadlines.
 *
 * @param deps Shutdown collaborators.
 * @returns Handler for SIGTERM and SIGINT.
 */
function createShutdown(deps: ShutdownDeps): (signal: 'SIGTERM' | 'SIGINT') => Promise<void> {
  let shuttingDown = false
  return async (signal) => {
    if (shuttingDown) return
    shuttingDown = true
    const { app, closePool, closeIdleConnections, stopWatcher, setExitCode, forceExit } = deps
    app.log.info({ signal }, 'shutting down')
    let exited = false
    const forceExitOnce = (): void => {
      if (exited) return
      exited = true
      forceExit(FAILURE_EXIT_CODE)
    }
    const hardDeadline = setTimeout(() => {
      app.log.error({ signal, timeoutMs: SHUTDOWN_TIMEOUT_MS }, 'shutdown timed out; forcing exit')
      forceExitOnce()
    }, SHUTDOWN_TIMEOUT_MS)
    // Reap keepalive sockets that become idle after their in-flight requests finish.
    const idleTimer = setInterval(closeIdleConnections, IDLE_CONNECTION_CLOSE_INTERVAL_MS)
    try {
      if (stopWatcher !== undefined) {
        try {
          await stopWatcher()
        } catch (error) {
          app.log.error({ err: error }, 'catalog watcher shutdown failed')
          setExitCode(FAILURE_EXIT_CODE)
        }
      }
      let fastifyTimer: ReturnType<typeof setTimeout> | undefined
      const fastifyClose = (async (): Promise<boolean> => {
        try {
          await app.close()
        } catch (error) {
          app.log.error({ err: error }, 'fastify shutdown failed')
          setExitCode(FAILURE_EXIT_CODE)
        }
        return false
      })()
      const fastifyDeadline = new Promise<boolean>((resolve) => {
        fastifyTimer = setTimeout(() => {
          app.log.error({ timeoutMs: FASTIFY_CLOSE_TIMEOUT_MS }, 'fastify shutdown timed out')
          resolve(true)
        }, FASTIFY_CLOSE_TIMEOUT_MS)
      })
      let fastifyTimedOut: boolean
      try {
        fastifyTimedOut = await Promise.race([fastifyClose, fastifyDeadline])
      } finally {
        clearTimeout(fastifyTimer)
      }
      try {
        await closePool()
      } catch (error) {
        app.log.error({ err: error }, 'postgres shutdown failed')
        setExitCode(FAILURE_EXIT_CODE)
      }
      if (fastifyTimedOut) forceExitOnce()
    } finally {
      clearInterval(idleTimer)
      clearTimeout(hardDeadline)
    }
  }
}

export { createShutdown }
