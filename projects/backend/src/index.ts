import { buildApp, parseTrustProxy } from './app.ts'
import { closePool } from './db.ts'
import { createShutdown } from './shutdown.ts'
import { assertStartupConfig, listenOptions } from './startup.ts'

assertStartupConfig()
const { host, port } = listenOptions()

const app = buildApp()
if (parseTrustProxy(process.env.TRUST_PROXY) === false) {
  app.log.warn('TRUST_PROXY is unset; behind a proxy every client shares the proxy IP for per-IP limits.')
}

const shutdown = createShutdown({
  app,
  closePool,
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

await app.listen({ host, port })
