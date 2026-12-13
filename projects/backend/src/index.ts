import { buildApp, parseTrustProxy } from './app.ts'
import { assertGenesisHash, assertSessionSecret } from './auth/config.ts'

const PORT = Number(process.env.PORT ?? '3001')

assertSessionSecret()
assertGenesisHash()
const app = buildApp()
if (parseTrustProxy(process.env.TRUST_PROXY) === false) {
  app.log.warn('TRUST_PROXY is unset; behind a proxy every client shares the proxy IP for per-IP limits.')
}

await app.listen({ port: PORT, host: '127.0.0.1' })
