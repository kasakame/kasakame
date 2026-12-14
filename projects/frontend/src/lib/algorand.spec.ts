import { AlgoAmount } from '@algorandfoundation/algokit-utils/types/amount'
import * as sdk from '@kasakame/sdk'
import algosdk from 'algosdk'
import { describe, expect, it, vi } from 'vitest'
import { algorand, fetchChainTimestamp, fetchSpendableBalance, waitForIndexerCatchUp, waitForIndexerRound } from './algorand'

type AccountInformation = Awaited<ReturnType<typeof algorand.account.getInformation>>

vi.mock('../utils/network/getAlgoClientConfigs', () => {
  const token = 'a'.repeat(64)
  return {
    appIdFromEnv: () => 1001n,
    getAlgodConfigFromViteEnvironment: () => ({ server: 'http://localhost', port: 4001, token, network: 'localnet' }),
    getIndexerConfigFromViteEnvironment: () => ({ server: 'http://localhost', port: 8980, token: { 'X-Indexer-API-Token': token } }),
    getIndexerFallbackConfigsFromViteEnvironment: () => [{ server: 'https://fallback.example', port: '', token: '', network: 'localnet' }],
  }
})

function accountInformation(balanceMicroAlgo: bigint, minBalanceMicroAlgo = 0n): AccountInformation {
  const amount = new AlgoAmount({ microAlgo: balanceMicroAlgo })
  const zero = new AlgoAmount({ microAlgo: 0n })
  return {
    address: new algosdk.Address(new Uint8Array(32)),
    balance: amount,
    amountWithoutPendingRewards: amount,
    minBalance: new AlgoAmount({ microAlgo: minBalanceMicroAlgo }),
    pendingRewards: zero,
    rewards: zero,
    validAsOfRound: 1n,
    status: 'Offline',
    totalAppsOptedIn: 0,
    totalAssetsOptedIn: 0,
    totalCreatedApps: 0,
    totalCreatedAssets: 0,
  }
}

describe('algorand service', () => {
  it('builds an AlgorandClient from the environment', () => {
    expect(algorand).toBeDefined()
  })

  it('re-exports the SDK chain plumbing', () => {
    expect(fetchChainTimestamp).toBe(sdk.fetchChainTimestamp)
    expect(waitForIndexerRound).toBe(sdk.waitForIndexerRound)
    expect(waitForIndexerCatchUp).toBe(sdk.waitForIndexerCatchUp)
  })

  it('reads spendable microAlgos above the account minimum', async () => {
    const getInformation = vi.spyOn(algorand.account, 'getInformation').mockResolvedValue(accountInformation(5_000_000n, 100_000n))

    await expect(fetchSpendableBalance('ADDRESS')).resolves.toBe(4_900_000n)
    expect(getInformation).toHaveBeenCalledWith('ADDRESS')
  })

  it('clamps a balance below the minimum to zero', async () => {
    vi.spyOn(algorand.account, 'getInformation').mockResolvedValue(accountInformation(50_000n, 100_000n))

    await expect(fetchSpendableBalance('ADDRESS')).resolves.toBe(0n)
  })

  it('treats an unfunded account as zero', async () => {
    vi.spyOn(algorand.account, 'getInformation').mockRejectedValue(new Error('account not found'))

    await expect(fetchSpendableBalance('ADDRESS')).resolves.toBe(0n)
  })

  it('rethrows a failed lookup so callers can show the right copy', async () => {
    vi.spyOn(algorand.account, 'getInformation').mockRejectedValue(new Error('socket hang up'))

    await expect(fetchSpendableBalance('ADDRESS')).rejects.toThrow('socket hang up')
  })
})
