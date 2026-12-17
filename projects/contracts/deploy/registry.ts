import { AlgorandClient, microAlgos } from '@algorandfoundation/algokit-utils'
import type { AppState } from '@algorandfoundation/algokit-utils/types/app'
import type { Arc56Contract } from '@algorandfoundation/algokit-utils/types/app-arc56'
import { AppFactory } from '@algorandfoundation/algokit-utils/types/app-factory'
import { PLATFORM_STORAGE_RESERVE_MICRO_ALGOS } from '@kasakame/constants'
import { specProgramHash } from '@kasakame/utils'
import { isLocalNetServer } from '@kasakame/utils/localnet/network'
import algosdk from 'algosdk'
import fs from 'node:fs'
import path from 'node:path'
import { resolveDeployerAccount } from './deployer'
import { parseRefundWindow, resolveSweepTarget } from './refund-window'

/** The Registry id and vault config a ClaimsVault deploy targets. */
export interface VaultDeployment {
  registryId: bigint
  sweepTarget: string
  refundWindow: bigint
}

/**
 * Whether a Registry byte field holds the given address.
 *
 * @param field The Registry global-state field.
 * @param address The address to compare.
 * @returns True when the raw bytes match.
 */
function sameAddress(field: AppState[string] | undefined, address: string): boolean {
  return field !== undefined && 'valueRaw' in field && algosdk.encodeAddress(field.valueRaw) === address
}

/**
 * Whether a Registry byte field holds the expected program hash.
 *
 * @param field The Registry global-state field.
 * @param expected The expected program hash.
 * @returns True when the raw bytes match.
 */
function sameProgramHash(field: AppState[string] | undefined, expected: Uint8Array): boolean {
  return field !== undefined && 'valueRaw' in field && Buffer.compare(Buffer.from(field.valueRaw), Buffer.from(expected)) === 0
}

/**
 * Reject a Registry that is already bound, configured differently, or built from different program hashes, before any vault MBR is spent.
 *
 * @param algorand Algorand client.
 * @param deployment The Registry id and vault config to deploy.
 */
export async function assertUnboundRegistry(algorand: AlgorandClient, deployment: VaultDeployment): Promise<void> {
  const state = await algorand.app.getGlobalState(deployment.registryId)
  if (state.vault === undefined) {
    throw new Error(`App ${deployment.registryId.toString()} is not a Registry (no vault global); check REGISTRY_APP_ID.`)
  }
  if (state.vault.value !== 0n) {
    throw new Error(`Registry ${deployment.registryId.toString()} already has a vault bound; refusing to deploy another.`)
  }
  if (!sameAddress(state.expectedSweepTarget, deployment.sweepTarget)) {
    throw new Error(
      `Registry ${deployment.registryId.toString()} was created with a different sweep target; match SWEEP_TARGET or deploy a new Registry.`,
    )
  }
  if (state.expectedRefundWindow?.value !== deployment.refundWindow) {
    throw new Error(
      `Registry ${deployment.registryId.toString()} was created with a different refund window; match REFUND_WINDOW_SECONDS or deploy a new Registry.`,
    )
  }
  if (!sameProgramHash(state.campaignProgramHash, artifactProgramHash('campaign/Campaign.arc56.json', 'Campaign.arc56.json'))) {
    throw new Error(
      `Registry ${deployment.registryId.toString()} was created with a different Campaign program hash; deploy matching build artifacts or a new Registry.`,
    )
  }
  if (!sameProgramHash(state.vaultProgramHash, artifactProgramHash('claimsvault/ClaimsVault.arc56.json', 'ClaimsVault.arc56.json'))) {
    throw new Error(
      `Registry ${deployment.registryId.toString()} was created with a different ClaimsVault program hash; deploy matching build artifacts or a new Registry.`,
    )
  }
}

/**
 * Read a compiled ARC-56 spec and return its program hash.
 *
 * @param relativePath Path under `smart_contracts/artifacts`.
 * @param name Spec name, used in the missing-bytecode error.
 * @returns The SHA-256 hash of the approval + clear-state programs.
 */
function artifactProgramHash(relativePath: string, name: string): Uint8Array {
  const spec = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../smart_contracts/artifacts', relativePath), 'utf8')) as Arc56Contract
  return specProgramHash(spec, name)
}

/**
 * Deploys the platform's `Registry` - the ownerless registry fixed at create (hashes, sweep target, refund window).
 *
 * @returns The deployed Registry's app id - feed it to the ClaimsVault deployer and configure it as
 * `VITE_REGISTRY_APP_ID` in the frontend.
 */
export async function deploy() {
  const algorand = AlgorandClient.fromEnvironment()

  const deployer = await resolveDeployerAccount(algorand)
  const isLocalNet = isLocalNetServer(process.env.ALGOD_SERVER)
  const sweepTarget = resolveSweepTarget(process.env.SWEEP_TARGET, deployer.addr.toString(), isLocalNet)
  const refundWindow = parseRefundWindow(process.env.REFUND_WINDOW_SECONDS)

  const specPath = path.resolve(__dirname, '../smart_contracts/artifacts/registry/Registry.arc56.json')
  const appSpec = JSON.parse(fs.readFileSync(specPath, 'utf8')) as Arc56Contract
  const registry = new AppFactory({ appSpec, algorand, defaultSender: deployer.addr })

  const { appClient } = await registry.send.create({
    method: 'create(byte[],byte[],address,uint64)void',
    args: [
      artifactProgramHash('campaign/Campaign.arc56.json', 'Campaign.arc56.json'),
      artifactProgramHash('claimsvault/ClaimsVault.arc56.json', 'ClaimsVault.arc56.json'),
      sweepTarget,
      refundWindow,
    ],
    sender: deployer.addr,
  })

  // Platform storage reserve: the account base plus headroom for registration deposits, which unregister pays back.
  await algorand.send.payment({
    sender: deployer.addr,
    receiver: appClient.appAddress,
    amount: microAlgos(PLATFORM_STORAGE_RESERVE_MICRO_ALGOS),
  })

  console.log(
    `Deployed Registry app ${appClient.appId.toString()} at ${appClient.appAddress.toString()}. ` +
      `Set VITE_REGISTRY_APP_ID=${appClient.appId.toString()} in the frontend's .env.localnet (or .env.testnet for TestNet).`,
  )
  return appClient.appId
}
