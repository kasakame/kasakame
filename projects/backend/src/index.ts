import { buildApp, parseTrustProxy } from './app.ts'
import { closePool } from './db.ts'
import { assertStartupConfig } from './startup.ts'

const PORT = Number(process.env.PORT ?? '3001')

assertStartupConfig()

const app = buildApp()
if (parseTrustProxy(process.env.TRUST_PROXY) === false) {
  app.log.warn('TRUST_PROXY is unset; behind a proxy every client shares the proxy IP for per-IP limits.')
}

let shuttingDown = false

/**
 * Stop accepting requests, drain Fastify, and close Postgres.
 *
 * @param signal Received signal name.
 */
async function shutdown(signal: 'SIGTERM' | 'SIGINT'): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  app.log.info({ signal }, 'shutting down')
  try {
    await app.close()
  } catch (error) {
    app.log.error({ err: error }, 'fastify shutdown failed')
    process.exitCode = 1
  } finally {
    try {
      await closePool()
    } catch (error) {
      app.log.error({ err: error }, 'postgres shutdown failed')
      process.exitCode = 1
    }
  }
}

process.once('SIGTERM', () => {
  void shutdown('SIGTERM')
})
process.once('SIGINT', () => {
  void shutdown('SIGINT')
})

await app.listen({ port: PORT, host: '127.0.0.1' })
