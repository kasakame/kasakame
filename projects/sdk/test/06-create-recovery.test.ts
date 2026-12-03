import { algorandFixture } from '@algorandfoundation/algokit-utils/testing'
import { MICRO_ALGOS_PER_ALGO, REGISTER_DEPOSIT_MICRO_ALGOS } from '@kasakame/constants'
import { accountInfo } from '@kasakame/utils/testing'
import { describe, expect, test } from 'vitest'
import { RegistryClient } from '../src/generated/RegistryClient.js'
import { deleteCampaign, fetchCampaignIds, fetchRegistrant, fetchVaultBox, registerCampaign } from '../src/index.js'
import { createTestCampaign, headerOf, session, setupSdkStack } from './utils/index.js'

describe('SDK create recovery (localnet)', () => {
  const fixture = algorandFixture()

  test('SDK-060 unbound Registry → registered: false → bind → register retry → delete', { tags: ['happy', 'always'] }, async () => {
    const stack = await setupSdkStack(fixture, { bindVault: false })
    const creator = await session(fixture, 50n)
    const creatorBeforeCreate = await accountInfo(stack.algorand, creator.address)
    const registryBefore = await accountInfo(stack.algorand, stack.registryAddress)

    const { appId, registered, registerError } = await createTestCampaign(creator, 10n * MICRO_ALGOS_PER_ALGO, {
      title: 'SDK create recovery',
      uri: 'ipfs://sdk-create-recovery',
    })
    expect(registered).toBe(false)
    expect(registerError?.type).toBe('chain-state')
    expect(registerError?.message).toMatch(/official vault not configured/u)
    expect(await fetchRegistrant(appId)).toBeUndefined()
    expect(await fetchVaultBox(appId)).toBeUndefined()
    expect((await headerOf(appId)).title).toStrictEqual('SDK create recovery')
    const creatorAfterCreate = await accountInfo(stack.algorand, creator.address)
    const campaignMbr = creatorAfterCreate.minBalance - creatorBeforeCreate.minBalance
    expect(campaignMbr).toBeGreaterThan(0n)

    const registry = new RegistryClient({
      algorand: stack.algorand,
      appId: stack.registryAppId,
      defaultSender: creator.address,
      defaultSigner: creator.signer,
    })
    await registry.send.bindVault({ args: [stack.vaultAppId], appReferences: [stack.vaultAppId] })
    await registerCampaign(appId, creator)
    expect(await fetchRegistrant(appId)).toBeDefined()
    const registryAfterRegister = await accountInfo(stack.algorand, stack.registryAddress)
    expect(registryAfterRegister.minBalance - registryBefore.minBalance).toStrictEqual(REGISTER_DEPOSIT_MICRO_ALGOS)
    expect(registryAfterRegister.balance - registryBefore.balance).toStrictEqual(REGISTER_DEPOSIT_MICRO_ALGOS)

    // A retry after the registration landed is a no-op, not an error.
    await registerCampaign(appId, creator)
    expect(await fetchRegistrant(appId)).toBeDefined()

    const creatorBeforeDelete = await accountInfo(stack.algorand, creator.address)
    await deleteCampaign(appId, creator)
    const creatorAfterDelete = await accountInfo(stack.algorand, creator.address)
    const registryAfterDelete = await accountInfo(stack.algorand, stack.registryAddress)
    expect(creatorBeforeDelete.minBalance - creatorAfterDelete.minBalance).toStrictEqual(campaignMbr)
    expect(creatorAfterDelete.balance - creatorBeforeDelete.balance).toStrictEqual(REGISTER_DEPOSIT_MICRO_ALGOS - 5n * stack.minFee)
    expect(registryAfterDelete).toStrictEqual(registryBefore)
    expect(await fetchRegistrant(appId)).toBeUndefined()
    await expect(stack.algorand.app.getById(appId)).rejects.toThrow()
  })

  test('SDK-061 mismatched Registry program hash fails before creating an app', { tags: ['bad', 'always'] }, async () => {
    const stack = await setupSdkStack(fixture, { campaignProgramHash: new Uint8Array(32) })
    const creator = await session(fixture, 50n)
    const before = await stack.algorand.account.getInformation(creator.address)

    await expect(createTestCampaign(creator, MICRO_ALGOS_PER_ALGO)).rejects.toThrow(/the Registry expects Campaign program hash/u)

    const after = await stack.algorand.account.getInformation(creator.address)
    expect(after.totalCreatedApps).toStrictEqual(before.totalCreatedApps)
    expect(await fetchCampaignIds()).toStrictEqual(new Set())
  })
})
