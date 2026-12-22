import { microAlgos } from '@algorandfoundation/algokit-utils'
import type { Arc56Contract } from '@algorandfoundation/algokit-utils/types/app-arc56'
import type { AlgorandFixture } from '@algorandfoundation/algokit-utils/types/testing'
import { MICRO_ALGOS_PER_ALGO, MIN_REFUND_WINDOW_SECONDS } from '@kasakame/constants'
import type { BackerLeaf, CreateCampaignResult, WalletSession } from '@kasakame/sdk'
import { clearTreeCache, configureSdk, createCampaign, fetchChainTimestamp, fetchMyLeaves, waitForIndexerCatchUp } from '@kasakame/sdk'
import { specProgramHash } from '@kasakame/utils'
import { advanceTime, deployPlatform } from '@kasakame/utils/testing'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Pool } from 'pg'
import { createSdkChain } from '../../src/catalog/watcher/chain.ts'
import { fetchCampaignMetadata } from '../../src/catalog/watcher/metadata.ts'
import type { WatcherStepResult } from '../../src/catalog/watcher/sync.ts'
import { runCatalogWatcherStep } from '../../src/catalog/watcher/sync.ts'
import type { CatalogWatcherDeps, WatcherLogger } from '../../src/catalog/watcher/types.ts'

const require = createRequire(import.meta.url)
const TEST_UTILS_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(TEST_UTILS_DIR, '../../../..')
const LOCALNET_INDEXER_SERVER = 'http://127.0.0.1'
const LOCALNET_INDEXER_PORT = '8980'
const LOCALNET_INDEXER_TOKEN = 'a'.repeat(64)
const DEFAULT_STARTING_ALGOS = 50n
const DEFAULT_GOAL_MICRO_ALGOS = MICRO_ALGOS_PER_ALGO
const TEST_DEADLINE_SECONDS = 90_000n
const METADATA_GATEWAY = 'https://ipfs.invalid/ipfs/'

/** Specs deployed by the backend LocalNet suite. */
interface BackendSpecs {
  campaign: Arc56Contract
  registry: Arc56Contract
  vault: Arc56Contract
}

/** Deployed Registry + bound ClaimsVault ids configured in the test-process SDK. */
interface LocalnetStack {
  registryAppId: bigint
  vaultAppId: bigint
}

function readSpec(file: string): Arc56Contract {
  if (!fs.existsSync(file)) {
    throw new Error(`${file} not found; run \`npm run build\` in projects/contracts or drop BACKEND_SPECS=local`)
  }
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- compiled ARC-56 output from the contracts build.
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Arc56Contract
}

function loadBackendSpecs(): BackendSpecs {
  const local = process.env.BACKEND_SPECS === 'local'
  const base = local
    ? path.join(REPO_ROOT, 'projects/contracts/smart_contracts/artifacts')
    : path.join(path.dirname(require.resolve('@kasakame/contracts/package.json')), 'dist/arc56')
  return {
    campaign: readSpec(path.join(base, 'campaign', 'Campaign.arc56.json')),
    registry: readSpec(path.join(base, 'registry', 'Registry.arc56.json')),
    vault: readSpec(path.join(base, 'claimsvault', 'ClaimsVault.arc56.json')),
  }
}

/**
 * Deploy Registry and ClaimsVault from the specs matching the installed SDK and point the test-process SDK at them.
 *
 * @param fixture The Algorand fixture.
 * @returns The deployed app ids.
 */
async function deployLocalnetStack(fixture: AlgorandFixture): Promise<LocalnetStack> {
  await fixture.newScope()
  const { algorand } = fixture.context
  const owner = await fixture.context.generateAccount({
    initialFunds: microAlgos(DEFAULT_STARTING_ALGOS * MICRO_ALGOS_PER_ALGO),
    suppressLog: true,
  })
  const specs = loadBackendSpecs()
  const { registry, vault } = await deployPlatform(algorand, {
    specs: { registry: specs.registry, vault: specs.vault },
    owner,
    sweepTarget: owner.addr.toString(),
    vaultWindowSeconds: BigInt(MIN_REFUND_WINDOW_SECONDS),
    campaignProgramHash: specProgramHash(specs.campaign, 'Campaign'),
  })
  configureSdk({ network: 'localnet', registryAppId: registry.appId, vaultAppId: vault.appId })
  return { registryAppId: registry.appId, vaultAppId: vault.appId }
}

/**
 * Create and fund a throwaway wallet session usable by the SDK.
 *
 * @param fixture The Algorand fixture.
 * @param algos Starting balance in ALGO.
 * @returns The wallet session.
 */
async function session(fixture: AlgorandFixture, algos = DEFAULT_STARTING_ALGOS): Promise<WalletSession> {
  const account = await fixture.context.generateAccount({
    initialFunds: microAlgos(algos * MICRO_ALGOS_PER_ALGO),
    suppressLog: true,
  })
  return { address: account.addr.toString(), signer: account.signer }
}

/**
 * Create a campaign with a chain-relative deadline through the public SDK.
 *
 * @param creator The creator wallet session.
 * @param title Campaign title stored on-chain.
 * @param metadataUri Metadata URI stored on-chain.
 * @param goalMicroAlgos Funding goal in microAlgos.
 * @returns The SDK create result.
 */
async function createTestCampaign(
  creator: WalletSession,
  title: string,
  metadataUri: string,
  goalMicroAlgos = DEFAULT_GOAL_MICRO_ALGOS,
): Promise<CreateCampaignResult> {
  const deadline = (await fetchChainTimestamp()) + TEST_DEADLINE_SECONDS
  return createCampaign(creator, title, metadataUri, goalMicroAlgos, deadline)
}

/**
 * Advance the dev-mode chain clock past a campaign deadline.
 *
 * @param fixture The Algorand fixture.
 * @param deadline Campaign deadline as a UNIX timestamp.
 */
async function advancePastDeadline(fixture: AlgorandFixture, deadline: bigint): Promise<void> {
  const seconds = Number(deadline - (await fetchChainTimestamp()) + 1n)
  if (seconds > 0) await advanceTime(fixture, seconds)
}

/**
 * Read a wallet's live leaves from fresh indexer data.
 *
 * @param appId Campaign application id.
 * @param address Wallet address.
 * @returns The live leaves.
 */
async function leavesOf(appId: bigint, address: string): Promise<BackerLeaf[]> {
  clearTreeCache()
  await waitForIndexerCatchUp()
  return fetchMyLeaves(appId, address)
}

/**
 * Build production catalog watcher dependencies for the deployed LocalNet stack and test pool.
 *
 * @param pool Postgres pool.
 * @param stack Deployed app ids.
 * @returns Watcher dependencies backed by the live indexer/SDK and Postgres.
 */
function createWatcherDeps(pool: Pool, stack: LocalnetStack): CatalogWatcherDeps {
  const chain = createSdkChain({
    registryAppId: stack.registryAppId,
    vaultAppId: stack.vaultAppId,
    indexer: { server: LOCALNET_INDEXER_SERVER, port: LOCALNET_INDEXER_PORT, token: LOCALNET_INDEXER_TOKEN },
  })
  const log: WatcherLogger = { info: () => undefined, warn: () => undefined, error: () => undefined }
  return {
    pool,
    chain,
    registryAppId: stack.registryAppId,
    vaultAppId: stack.vaultAppId,
    metadata: (uri, signal) => fetchCampaignMetadata(uri, METADATA_GATEWAY, signal),
    log,
  }
}

/**
 * Wait for the indexer to catch up and drain every pending catalog watcher step.
 *
 * @param deps Watcher dependencies.
 * @returns The final watcher step summary.
 */
async function syncWatcher(deps: CatalogWatcherDeps): Promise<WatcherStepResult> {
  await waitForIndexerCatchUp()
  let result = await runCatalogWatcherStep(deps)
  // Each step scans at most 100 rounds, so keep stepping until the checkpoint reaches the indexer head.
  while (!result.bootstrapped && result.rounds > 0) result = await runCatalogWatcherStep(deps)
  return result
}

export { advancePastDeadline, createTestCampaign, createWatcherDeps, deployLocalnetStack, leavesOf, session, syncWatcher }
export type { LocalnetStack }
