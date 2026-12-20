import { buildApp } from './app.ts'
import { closePool, createPool } from './db.ts'
import { createShutdown } from './shutdown.ts'
import { loadConfig } from './startup.ts'

const config = loadConfig()
const pool = createPool(config)
const app = buildApp({ config, pool })
if (config.trustProxy === false) {
  app.log.warn('TRUST_PROXY is unset; behind a proxy every client shares the proxy IP for per-IP limits.')
}

const shutdown = createShutdown({
  app,
  closePool: () => closePool(pool),
  closeIdleConnections: () => {
    app.server.closeIdleConnections()
  },
  setExitCode: (code) => {
    process.exitCode = code
  },
  // eslint-disable-next-line n/no-process-exit -- a shutdown deadline must terminate hung requests and sockets.
  forceExit: (code) => process.exit(code),
})

process.once('SIGTERM', () => {
  void shutdown('SIGTERM')
})
process.once('SIGINT', () => {
  void shutdown('SIGINT')
})

await app.listen({ host: config.host, port: config.port })
