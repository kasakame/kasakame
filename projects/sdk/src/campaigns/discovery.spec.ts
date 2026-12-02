import { REGISTRY_BOX_PREFIX, VAULT_BOX_PREFIX } from '@kasakame/constants'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SdkLogger } from '../runtime/log.js'
import { setSdkLogger } from '../runtime/log.js'
import { enumerateCampaigns, fetchRegisteredCampaignIds, isRegistered } from './index.js'

const CAMPAIGN_ID = 7n
const OTHER_CAMPAIGN_ID = 42n

vi.mock('../runtime/config.js', () => ({
  getSdkConfig: () => ({
    algorand: {
      client: {
        indexer: {
          searchForApplicationBoxes: (...args: unknown[]) => searchForApplicationBoxesMock(...args),
        },
      },
    },
    registryAppId: registryAppIdMock(),
    vaultAppId: 2002n,
  }),
}))

vi.mock('../generated/RegistryClient.js', () => ({
  RegistryClient: class {
    state = { box: { registered: { value: (...args: unknown[]) => registeredValueMock(...args) } } }
  },
}))

const { registryAppIdMock, searchForApplicationBoxesMock, registeredValueMock } = vi.hoisted(() => ({
  registryAppIdMock: vi.fn<(...args: unknown[]) => unknown>(() => 1001n),
  searchForApplicationBoxesMock: vi.fn<(...args: unknown[]) => unknown>(),
  registeredValueMock: vi.fn<(...args: unknown[]) => unknown>(),
}))

// Indexer `searchForApplicationBoxes` returns a limit/nextToken/do chain, mocked per app id: 1001n => registry boxes, 2002n => vault boxes.
let registryBoxesValue: { boxes: { name: Uint8Array }[]; nextToken: string | undefined }
let vaultBoxesValue: { boxes: { name: Uint8Array }[]; nextToken: string | undefined }
interface MockChain {
  limit: (...args: unknown[]) => unknown
  nextToken: (...args: unknown[]) => unknown
  do: (...args: unknown[]) => unknown
}

const registryLimitMock = vi.fn<(...args: unknown[]) => unknown>(() => registryChain)
const registryNextTokenMock = vi.fn<(...args: unknown[]) => unknown>(() => registryChain)
const registryDoMock = vi.fn<(...args: unknown[]) => unknown>(() => Promise.resolve(registryBoxesValue))
const registryChain: MockChain = { limit: registryLimitMock, nextToken: registryNextTokenMock, do: registryDoMock }
const vaultLimitMock = vi.fn<(...args: unknown[]) => unknown>(() => vaultChain)
const vaultNextTokenMock = vi.fn<(...args: unknown[]) => unknown>(() => vaultChain)
const vaultDoMock = vi.fn<(...args: unknown[]) => unknown>(() => Promise.resolve(vaultBoxesValue))
const vaultChain: MockChain = { limit: vaultLimitMock, nextToken: vaultNextTokenMock, do: vaultDoMock }
const emptyChain = {
  limit: () => emptyChain,
  nextToken: () => emptyChain,
  do: () => Promise.resolve({ boxes: [], nextToken: undefined }),
}
searchForApplicationBoxesMock.mockImplementation((appId) => {
  if (appId === 1001n) return registryChain
  if (appId === 2002n) return vaultChain
  return emptyChain
})

function boxName(appId: bigint, prefix: number): Uint8Array {
  const bytes = new Uint8Array(9)
  bytes[0] = prefix
  let remaining = appId
  for (let i = 8; i >= 1; i--) {
    bytes[i] = Number(remaining & 0xffn)
    remaining >>= 8n
  }
  return bytes
}

const REGISTRATION_BOX_PREFIX_BYTE = REGISTRY_BOX_PREFIX.charCodeAt(0)
const VAULT_BOX_PREFIX_BYTE = VAULT_BOX_PREFIX.charCodeAt(0)

/**
 * A Registry registration box name: 'r' + the 8-byte big-endian app id.
 *
 * @param appId The campaign app id to encode.
 * @returns The 9-byte box name.
 */
function registrationBoxName(appId: bigint): Uint8Array {
  return boxName(appId, REGISTRATION_BOX_PREFIX_BYTE)
}

function boxSearchBuilder(getBoxes: () => { name: Uint8Array }[]): unknown {
  return {
    limit: () => boxSearchBuilder(getBoxes),
    nextToken: () => boxSearchBuilder(getBoxes),
    do: () => ({ boxes: getBoxes(), nextToken: undefined }),
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  registryAppIdMock.mockReturnValue(1001n)
  registryBoxesValue = { boxes: [], nextToken: undefined }
  vaultBoxesValue = { boxes: [], nextToken: undefined }
  searchForApplicationBoxesMock.mockImplementation((appId) => {
    if (appId === 1001n) return registryChain
    if (appId === 2002n) return vaultChain
    return emptyChain
  })
  registryLimitMock.mockImplementation(() => registryChain)
  registryNextTokenMock.mockImplementation(() => registryChain)
  registryDoMock.mockImplementation(() => Promise.resolve(registryBoxesValue))
  vaultLimitMock.mockImplementation(() => vaultChain)
  vaultNextTokenMock.mockImplementation(() => vaultChain)
  vaultDoMock.mockImplementation(() => Promise.resolve(vaultBoxesValue))
})

afterEach(() => {
  setSdkLogger(undefined)
})

describe('enumerateCampaigns', () => {
  it('lists registry-registered campaign ids', async () => {
    registryBoxesValue = {
      boxes: [
        { name: boxName(CAMPAIGN_ID, REGISTRATION_BOX_PREFIX_BYTE) },
        { name: boxName(OTHER_CAMPAIGN_ID, REGISTRATION_BOX_PREFIX_BYTE) },
      ],
      nextToken: undefined,
    }
    const ids = await enumerateCampaigns()
    expect(ids).toStrictEqual(new Set([CAMPAIGN_ID, OTHER_CAMPAIGN_ID]))
    expect(searchForApplicationBoxesMock).toHaveBeenCalledWith(1001n)
    expect(searchForApplicationBoxesMock).toHaveBeenCalledWith(2002n)
    expect(registryLimitMock).toHaveBeenCalledWith(1000)
  })

  it('logs a scan summary for each source', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    registryBoxesValue = { boxes: [{ name: boxName(CAMPAIGN_ID, REGISTRATION_BOX_PREFIX_BYTE) }], nextToken: undefined }
    vaultBoxesValue = { boxes: [{ name: boxName(9n, VAULT_BOX_PREFIX_BYTE) }], nextToken: undefined }

    await enumerateCampaigns()
    const registryScan = debug.mock.calls.find(([event]) => event === 'registry.scan')?.[1]
    expect(registryScan).toMatchObject({ registryAppId: '1001', pages: 1, boxes: 1, decoded: 1 })
    expect(registryScan?.durationMs).toStrictEqual(expect.any(Number))
    const vaultScan = debug.mock.calls.find(([event]) => event === 'vault.scan')?.[1]
    expect(vaultScan).toMatchObject({ vaultAppId: '2002', pages: 1, boxes: 1, decoded: 1 })
    expect(vaultScan?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('includes vault-boxed campaigns not registered with the registry', async () => {
    registryBoxesValue = { boxes: [{ name: boxName(CAMPAIGN_ID, REGISTRATION_BOX_PREFIX_BYTE) }], nextToken: undefined }
    vaultBoxesValue = { boxes: [{ name: boxName(9n, VAULT_BOX_PREFIX_BYTE) }], nextToken: undefined }
    const ids = await enumerateCampaigns()
    expect(ids).toStrictEqual(new Set([CAMPAIGN_ID, 9n]))
  })

  it('dedupes campaigns present in both the registry and the vault', async () => {
    registryBoxesValue = { boxes: [{ name: boxName(CAMPAIGN_ID, REGISTRATION_BOX_PREFIX_BYTE) }], nextToken: undefined }
    vaultBoxesValue = { boxes: [{ name: boxName(CAMPAIGN_ID, VAULT_BOX_PREFIX_BYTE) }], nextToken: undefined }
    const ids = await enumerateCampaigns()
    expect(ids).toStrictEqual(new Set([CAMPAIGN_ID]))
  })

  it('returns an empty set when neither source lists campaigns', async () => {
    const ids = await enumerateCampaigns()
    expect(ids).toStrictEqual(new Set())
  })

  it('skips malformed box names from either source and logs them', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    registryBoxesValue = {
      boxes: [
        { name: boxName(CAMPAIGN_ID, REGISTRATION_BOX_PREFIX_BYTE) },
        { name: new Uint8Array([REGISTRATION_BOX_PREFIX_BYTE, 0, 0, 0, 0, 0, 0, 0]) }, // 8 bytes: wrong length
        { name: new Uint8Array([0x00, 0, 0, 0, 0, 0, 0, 0, 7]) }, // 9 bytes: wrong prefix
      ],
      nextToken: undefined,
    }
    vaultBoxesValue = {
      boxes: [
        { name: boxName(9n, VAULT_BOX_PREFIX_BYTE) },
        { name: new Uint8Array([VAULT_BOX_PREFIX_BYTE, 0, 0, 0, 0, 0, 0, 0]) }, // 8 bytes: wrong length
      ],
      nextToken: undefined,
    }
    const ids = await enumerateCampaigns()
    expect(ids).toStrictEqual(new Set([CAMPAIGN_ID, 9n]))
    expect(debug).toHaveBeenCalledWith('campaign.decode.invalid-box', { nameHex: '7200000000000000', prefix: REGISTRATION_BOX_PREFIX_BYTE })
    expect(debug).toHaveBeenCalledWith('campaign.decode.invalid-box', {
      nameHex: '000000000000000007',
      prefix: REGISTRATION_BOX_PREFIX_BYTE,
    })
    expect(debug).toHaveBeenCalledWith('campaign.decode.invalid-box', { nameHex: '6300000000000000', prefix: VAULT_BOX_PREFIX_BYTE })
  })

  it('skips the registry when no registry is configured', async () => {
    registryAppIdMock.mockReturnValue(0n)
    vaultBoxesValue = { boxes: [{ name: boxName(9n, VAULT_BOX_PREFIX_BYTE) }], nextToken: undefined }
    const ids = await enumerateCampaigns()
    expect(ids).toStrictEqual(new Set([9n]))
    expect(searchForApplicationBoxesMock).not.toHaveBeenCalledWith(1001n)
    expect(searchForApplicationBoxesMock).toHaveBeenCalledWith(2002n)
  })

  it('paginates both box searches across multiple pages', async () => {
    registryDoMock
      .mockResolvedValueOnce({ boxes: [{ name: boxName(CAMPAIGN_ID, REGISTRATION_BOX_PREFIX_BYTE) }], nextToken: 't' })
      .mockResolvedValueOnce({ boxes: [{ name: boxName(OTHER_CAMPAIGN_ID, REGISTRATION_BOX_PREFIX_BYTE) }], nextToken: undefined })
    vaultDoMock
      .mockResolvedValueOnce({ boxes: [], nextToken: 'vt' })
      .mockResolvedValueOnce({ boxes: [{ name: boxName(9n, VAULT_BOX_PREFIX_BYTE) }], nextToken: undefined })
    const ids = await enumerateCampaigns()
    expect(ids).toStrictEqual(new Set([CAMPAIGN_ID, OTHER_CAMPAIGN_ID, 9n]))
    expect(registryNextTokenMock).toHaveBeenCalledWith('t')
    expect(vaultNextTokenMock).toHaveBeenCalledWith('vt')
  })
})

describe('fetchRegisteredCampaignIds', () => {
  it('decodes registration box names into app ids', async () => {
    searchForApplicationBoxesMock.mockImplementation(() =>
      boxSearchBuilder(() => [
        { name: registrationBoxName(CAMPAIGN_ID) },
        { name: registrationBoxName(1_234_567_890n) },
        { name: new Uint8Array([REGISTRATION_BOX_PREFIX_BYTE, 1, 2, 3]) }, // malformed: too short
        { name: new Uint8Array([0x71, 1, 2, 3, 4, 5, 6, 7, 8]) }, // wrong prefix
      ]),
    )
    const ids = await fetchRegisteredCampaignIds(1001n)
    expect([...ids]).toStrictEqual([CAMPAIGN_ID, 1_234_567_890n])
  })

  it('follows box search pages', async () => {
    const pages = [{ boxes: [{ name: registrationBoxName(CAMPAIGN_ID) }], nextToken: 't' }, { boxes: [{ name: registrationBoxName(8n) }] }]
    searchForApplicationBoxesMock.mockImplementation(() => ({
      limit: () => ({
        nextToken: () => ({
          do: () => Promise.resolve(pages.shift() ?? { boxes: [] }),
        }),
        do: () => Promise.resolve(pages.shift() ?? { boxes: [] }),
      }),
    }))
    expect([...(await fetchRegisteredCampaignIds(1001n))]).toStrictEqual([CAMPAIGN_ID, 8n])
  })
})

describe('isRegistered', () => {
  it('reads the Registry registration box and logs the result', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    registeredValueMock.mockResolvedValue('ADDRESS')
    await expect(isRegistered(OTHER_CAMPAIGN_ID)).resolves.toBe(true)
    expect(registeredValueMock).toHaveBeenCalledWith(OTHER_CAMPAIGN_ID)
    expect(debug).toHaveBeenCalledWith('registry.is-registered', { appId: '42', registered: true })
  })

  it('returns false when the registration box is missing', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    await expect(isRegistered(OTHER_CAMPAIGN_ID)).resolves.toBe(false)
    expect(debug).toHaveBeenCalledWith('registry.is-registered', { appId: '42', registered: false })
  })

  it('returns false when algod reports the registration box missing', async () => {
    registeredValueMock.mockRejectedValue(new Error('Network request error. Received status 404 (Not Found): box not found'))
    await expect(isRegistered(OTHER_CAMPAIGN_ID)).resolves.toBe(false)
  })

  it('rethrows other registration read errors', async () => {
    registeredValueMock.mockRejectedValue(new Error('algod unavailable'))
    await expect(isRegistered(OTHER_CAMPAIGN_ID)).rejects.toThrow('algod unavailable')
  })

  it('returns false without a configured Registry', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    registryAppIdMock.mockReturnValue(0n)
    await expect(isRegistered(OTHER_CAMPAIGN_ID)).resolves.toBe(false)
    expect(registeredValueMock).not.toHaveBeenCalled()
    expect(debug).toHaveBeenCalledWith('registry.is-registered', { appId: '42', registered: false })
  })
})
