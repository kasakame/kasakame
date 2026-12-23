import { configureSdk } from '@kasakame/sdk'
import { buildApp } from './app.ts'
import type { CatalogChain } from './catalog/watcher/chain.ts'
import { createSdkChain } from './catalog/watcher/chain.ts'
import { startCatalogWatcher } from './catalog/watcher/loop.ts'
import { fetchCampaignMetadata } from './catalog/watcher/metadata.ts'
import { closePool, createPool } from './db.ts'
import { createShutdown } from './shutdown.ts'
import { buildStartupSummary, loadConfig } from './startup.ts'

const config = loadConfig()
const pool = createPool(config)
const { watcher } = config
let chain: CatalogChain | undefined
if (watcher !== undefined) {
  configureSdk({
    algod: watcher.algod,
    indexer: watcher.indexer,
    registryAppId: watcher.registryAppId,
    vaultAppId: watcher.vaultAppId,
  })
  chain = createSdkChain({ registryAppId: watcher.registryAppId, vaultAppId: watcher.vaultAppId, indexer: watcher.indexer })
}
const app = buildApp({ config, pool, ...(chain === undefined ? {} : { chain }) })
if (config.trustProxy === false) {
  app.log.warn('TRUST_PROXY is unset; behind a proxy every client shares the proxy IP for per-IP limits.')
}
let stopWatcher: (() => Promise<void>) | undefined
if (watcher !== undefined && chain !== undefined) {
  stopWatcher = startCatalogWatcher(
    {
      pool,
      chain,
      registryAppId: watcher.registryAppId,
      vaultAppId: watcher.vaultAppId,
      metadata: (uri, signal) => fetchCampaignMetadata(uri, config.ipfsGateway, signal),
      log: app.log,
    },
    watcher.pollIntervalMs,
  )
}

const shutdown = createShutdown({
  app,
  closePool: () => closePool(pool),
  closeIdleConnections: () => {
    app.server.closeIdleConnections()
  },
  ...(stopWatcher === undefined ? {} : { stopWatcher }),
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
app.log.info(buildStartupSummary(config), 'backend startup summary')
