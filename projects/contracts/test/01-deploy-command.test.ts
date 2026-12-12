import { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { AppFactory } from '@algorandfoundation/algokit-utils/types/app-factory'
import { ACCOUNT_BASE_MICRO_ALGOS, PLATFORM_STORAGE_RESERVE_MICRO_ALGOS } from '@kasakame/constants'
import { specProgramHash } from '@kasakame/utils'
import { isLocalNetServer } from '@kasakame/utils/localnet/network'
import { accountInfo } from '@kasakame/utils/testing'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { DEFAULT_REFUND_WINDOW_SECONDS } from '../deploy/refund-window'
import { asBytes, loadContractSpecs } from './utils'

const PROJECT_DIR = path.resolve(__dirname, '..')
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm'

// Empty values win over `.env.localnet`; the deploy reads empty as "use the LocalNet default".
const PINNED_ENV = {
  SWEEP_TARGET: '',
  REFUND_WINDOW_SECONDS: '',
  REGISTRY_APP_ID: '',
  VAULT_APP_ID: '',
  DEPLOYER_MNEMONIC: '',
  DEPLOYER_ADDRESS: '',
}

function assertLocalNet(): void {
  if (!isLocalNetServer(process.env.ALGOD_SERVER)) {
    throw new Error('the deploy smoke runs on LocalNet only; unset ALGOD_SERVER or point it at localhost/127.0.0.1')
  }
}

function deployedAppId(output: string, pattern: RegExp, label: string): bigint {
  const id = pattern.exec(output)?.[1]
  if (id === undefined) throw new Error(`missing ${label} app id in deploy output:\n${output}`)
  return BigInt(id)
}

async function appCreator(algorand: AlgorandClient, appId: bigint): Promise<string> {
  const app = await algorand.client.algod.getApplicationByID(Number(appId)).do()
  if (app.params === undefined) throw new Error(`app ${appId.toString()} has no params`)
  return app.params.creator.toString()
}

/**
 * 01 - the operator deploy command: `npm run deploy:localnet` creates and binds the platform from the built artifacts.
 */
describe('01 deploy command', () => {
  test('CON-007 deploy:localnet creates and binds the Registry and vault', { tags: ['smoke', 'always'] }, async () => {
    assertLocalNet()

    const specs = loadContractSpecs()
    const output = execFileSync(NPM, ['run', 'deploy:localnet'], {
      cwd: PROJECT_DIR,
      encoding: 'utf8',
      env: { ...process.env, ...PINNED_ENV },
      timeout: 120_000,
    })
    const registryAppId = deployedAppId(output, /Deployed Registry app (\d+)/u, 'Registry')
    const vaultAppId = deployedAppId(output, /Deployed ClaimsVault app (\d+)/u, 'ClaimsVault')

    const algorand = AlgorandClient.fromEnvironment()
    const registry = new AppFactory({ appSpec: specs.registry, algorand }).getAppClientById({ appId: registryAppId })
    const vault = new AppFactory({ appSpec: specs.vault, algorand }).getAppClientById({ appId: vaultAppId })
    const creator = await appCreator(algorand, registryAppId)

    expect(await registry.state.global.getValue('vault')).toStrictEqual(vaultAppId)
    expect(Buffer.from(asBytes(await registry.state.global.getValue('campaignProgramHash')))).toStrictEqual(
      Buffer.from(specProgramHash(specs.campaign, 'Campaign.arc56.json')),
    )
    expect(Buffer.from(asBytes(await registry.state.global.getValue('vaultProgramHash')))).toStrictEqual(
      Buffer.from(specProgramHash(specs.vault, 'ClaimsVault.arc56.json')),
    )
    expect(await registry.state.global.getValue('expectedSweepTarget')).toStrictEqual(creator)
    expect(await registry.state.global.getValue('expectedRefundWindow')).toStrictEqual(DEFAULT_REFUND_WINDOW_SECONDS)

    expect(await vault.state.global.getValue('registry')).toStrictEqual(registryAppId)
    expect(await vault.state.global.getValue('sweepTarget')).toStrictEqual(creator)
    expect(await vault.state.global.getValue('refundWindow')).toStrictEqual(DEFAULT_REFUND_WINDOW_SECONDS)

    expect(await accountInfo(algorand, registry.appAddress.toString())).toStrictEqual({
      balance: PLATFORM_STORAGE_RESERVE_MICRO_ALGOS,
      minBalance: ACCOUNT_BASE_MICRO_ALGOS,
    })
    expect(await accountInfo(algorand, vault.appAddress.toString())).toStrictEqual({
      balance: PLATFORM_STORAGE_RESERVE_MICRO_ALGOS,
      minBalance: ACCOUNT_BASE_MICRO_ALGOS,
    })
  })
})
