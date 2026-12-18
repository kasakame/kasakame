import type { ISessionStorage, IWalletConnectSession } from '@perawallet/walletconnect'
import type { Transaction } from 'algosdk'
import {
  generateAccount,
  makeBasicAccountTransactionSigner,
  makePaymentTxnWithSuggestedParamsFromObject,
  signTransactionWithSigner,
} from 'algosdk'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCliLogLevel } from '../../log.js'
import { resolveBridge } from './bridge.js'
import { describeSession } from './client.js'
import { login, logout, openWalletConnection, whoami } from './index.js'
import { defaultSessionStoragePath, FileSessionStorage } from './storage.js'

const walletConnectCtor = vi.hoisted(() => vi.fn<(options: { storage: ISessionStorage; bridge?: string }) => FakeClient>())
const qrGenerate = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())

vi.mock('@perawallet/walletconnect', () => ({ WalletConnect: walletConnectCtor }))
vi.mock('qrcode-terminal', () => ({ default: { generate: qrGenerate } }))

const ACCOUNT = generateAccount()
const OTHER_ACCOUNT = generateAccount()
const ADDRESS = ACCOUNT.addr.toString()
const OTHER_ADDRESS = OTHER_ACCOUNT.addr.toString()

interface FakeClient {
  connected: boolean
  accounts: string[]
  session: IWalletConnectSession
  uri: string
  chainId: number
  storage: ISessionStorage
  connectSession?: IWalletConnectSession
  createSession: ReturnType<typeof vi.fn>
  killSession: ReturnType<typeof vi.fn>
  on: ReturnType<typeof vi.fn>
  sendCustomRequest: ReturnType<typeof vi.fn>
  transportClose: ReturnType<typeof vi.fn>
  emit: (event: string, error: Error | null, payload?: unknown) => void
}

const created: FakeClient[] = []

function makeSession(overrides: Partial<IWalletConnectSession> = {}): IWalletConnectSession {
  return {
    connected: true,
    accounts: [ADDRESS],
    chainId: 4160,
    bridge: 'https://wallet-connect-a.perawallet.app',
    key: 'key',
    clientId: 'client',
    clientMeta: { name: 'kasakame CLI', description: 'CLI', url: 'https://kasakame.com', icons: [] },
    peerId: 'peer',
    peerMeta: { name: 'Pera Wallet', description: 'Pera Wallet', url: 'https://perawallet.app', icons: [] },
    handshakeId: 1,
    handshakeTopic: 'topic-1',
    ...overrides,
  }
}

function makeClient(storage: ISessionStorage): FakeClient {
  const stored = storage.getSession()
  const listeners = new Map<string, (error: Error | null, payload: unknown) => void>()
  const client: FakeClient = {
    connected: stored?.connected ?? false,
    accounts: stored?.accounts ?? [],
    session: stored ?? makeSession({ connected: false, accounts: [] }),
    uri: 'wc:test-uri',
    chainId: stored?.chainId ?? 4160,
    storage,
    createSession: vi.fn<(...args: unknown[]) => unknown>(() => Promise.resolve()),
    killSession: vi.fn<(...args: unknown[]) => unknown>(() => {
      storage.removeSession()
      return Promise.resolve()
    }),
    on: vi.fn<(event: string, callback: (error: Error | null, payload: unknown) => void) => void>((event, callback) => {
      listeners.set(event, callback)
    }),
    sendCustomRequest: vi.fn<(...args: unknown[]) => unknown>(),
    transportClose: vi.fn<(...args: unknown[]) => unknown>(),
    emit: (event, error, payload = null) => {
      if (event === 'connect' && error === null) {
        const session = client.connectSession ?? makeSession()
        storage.setSession(session)
        client.accounts = session.accounts
        client.session = session
      }
      listeners.get(event)?.(error, payload)
    },
  }
  created.push(client)
  return client
}

function lastClient(): FakeClient {
  const client = created[created.length - 1]
  if (client === undefined) throw new Error('no client was created')
  return client
}
function makeTxn(sender: string = ADDRESS): Transaction {
  return makePaymentTxnWithSuggestedParamsFromObject({
    sender,
    receiver: ADDRESS,
    amount: 0,
    suggestedParams: {
      fee: 0,
      minFee: 1000,
      flatFee: true,
      firstValid: 1,
      lastValid: 1000,
      genesisHash: new Uint8Array(32),
      genesisID: 'testnet-v1.0',
    },
  })
}

function stubBridgeConfig(servers: string[]): void {
  vi.stubGlobal(
    'fetch',
    vi.fn<(...args: unknown[]) => unknown>(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ servers }) })),
  )
}

let workDir: string
let sessionPath: string

beforeEach(() => {
  vi.clearAllMocks()
  created.length = 0
  walletConnectCtor.mockImplementation(function MockWalletConnect(options: { storage: ISessionStorage }) {
    return makeClient(options.storage)
  })
  workDir = mkdtempSync(join(tmpdir(), 'kasakame-cli-'))
  sessionPath = join(workDir, 'testnet.json')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  setCliLogLevel(undefined)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  rmSync(workDir, { recursive: true, force: true })
})

describe('FileSessionStorage', () => {
  it('does not create storage paths when only reading', () => {
    const file = join(workDir, 'missing', 'testnet.json')

    expect(new FileSessionStorage(file).getSession()).toBeNull()
    expect(existsSync(dirname(file))).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('tightens existing permissions and writes atomically', () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()), { mode: 0o644 })
    const storage = new FileSessionStorage(sessionPath)

    storage.setSession(makeSession({ peerId: 'next' }))

    expect(JSON.parse(readFileSync(sessionPath, 'utf8'))).toMatchObject({ peerId: 'next' })
    expect(readdirSync(dirname(sessionPath)).filter((name) => name.endsWith('.tmp'))).toStrictEqual([])
    expect(statSync(sessionPath).mode & 0o777).toBe(0o600)
    expect(statSync(dirname(sessionPath)).mode & 0o777).toBe(0o700)
  })
})

describe('defaultSessionStoragePath', () => {
  it('keeps the TestNet session under the kasakame home', () => {
    expect(defaultSessionStoragePath()).toContain(join('.kasakame', 'walletconnect', 'testnet.json'))
  })
})

describe('resolveBridge', () => {
  it('rejects a non-https override', async () => {
    await expect(resolveBridge({ bridge: 'http://insecure.example' })).rejects.toThrow('https URL')
  })

  it('rejects an unparseable override', async () => {
    await expect(resolveBridge({ bridge: 'not a url' })).rejects.toThrow('https URL')
  })

  it('filters non-https bridges from the config', async () => {
    stubBridgeConfig(['http://insecure.example'])

    await expect(resolveBridge({})).resolves.toBe('https://wallet-connect-a.perawallet.app')
  })

  it('falls back when the config response is not ok', async () => {
    const fetchMock = vi.fn<(...args: unknown[]) => unknown>(() =>
      Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({ servers: ['https://bridge'] }) }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(resolveBridge({})).resolves.toBe('https://wallet-connect-a.perawallet.app')
  })

  it('bounds the config fetch with an abort signal', async () => {
    const fetchMock = vi.fn<(...args: unknown[]) => unknown>(() =>
      Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ servers: ['https://bridge'] }) }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await resolveBridge({})

    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe('https://wc.perawallet.app/config.json')
    const signal = typeof init === 'object' && init !== null && 'signal' in init ? init.signal : undefined
    expect(signal).toBeInstanceOf(AbortSignal)
  })
})

describe('describeSession', () => {
  it('maps the stored session details', () => {
    expect(describeSession(makeSession())).toStrictEqual({
      address: ADDRESS,
      walletName: 'Pera Wallet',
    })
  })

  it('falls back to a generic wallet name', () => {
    expect(describeSession(makeSession({ peerMeta: null })).walletName).toBe('WalletConnect wallet')
    expect(describeSession(makeSession({ peerMeta: { name: '   ', description: '', url: '', icons: [] } })).walletName).toBe(
      'WalletConnect wallet',
    )
  })

  it('rejects a session without accounts', () => {
    expect(() => describeSession(makeSession({ accounts: [] }))).toThrow('no valid Algorand account')
  })

  it('rejects an invalid account address', () => {
    expect(() => describeSession(makeSession({ accounts: ['not-an-address'] }))).toThrow('no valid Algorand account')
  })

  it('rejects a session from another chain', () => {
    expect(() => describeSession(makeSession({ chainId: 1 }))).toThrow('expected Algorand TestNet')
  })
})

describe('login', () => {
  it('reuses a stored session', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))

    const result = await login({ bridge: 'https://bridge', storagePath: sessionPath })

    expect(result.reused).toBe(true)
    expect(result.session.address).toBe(ADDRESS)
    expect(lastClient().createSession).not.toHaveBeenCalled()
    expect(lastClient().transportClose).toHaveBeenCalled()
  })

  it.each([
    ['corrupt', 'not json'],
    ['disconnected', JSON.stringify(makeSession({ connected: false }))],
    ['wrong-chain', JSON.stringify(makeSession({ chainId: 1 }))],
    ['empty-account', JSON.stringify(makeSession({ accounts: [] }))],
    ['invalid-account', JSON.stringify(makeSession({ accounts: ['not-an-address'] }))],
    ['http-bridge', JSON.stringify(makeSession({ bridge: 'http://insecure.example' }))],
    ['malformed-bridge', JSON.stringify(makeSession({ bridge: 'not a url' }))],
  ])('replaces a %s stored session and starts a fresh pairing', async (_label, contents) => {
    writeFileSync(sessionPath, contents)

    const pending = login({ bridge: 'https://bridge', storagePath: sessionPath })
    await vi.waitFor(() => {
      expect(lastClient().on).toHaveBeenCalled()
    })

    expect(existsSync(sessionPath)).toBe(false)
    const client = lastClient()
    client.emit('connect', null, { params: [{ accounts: [ADDRESS] }] })
    const result = await pending

    expect(result.reused).toBe(false)
    expect(result.session.address).toBe(ADDRESS)
    expect(client.createSession).toHaveBeenCalledWith({ chainId: 4160 })
    expect(whoami({ storagePath: sessionPath })?.address).toBe(ADDRESS)
  })

  it('pairs a new session and prints the QR with algorand=true', async () => {
    const pending = login({ bridge: 'https://bridge', storagePath: sessionPath })
    await vi.waitFor(() => {
      expect(lastClient().on).toHaveBeenCalled()
    })

    const client = lastClient()
    client.emit('connect', null, { params: [{ accounts: [ADDRESS] }] })
    const result = await pending

    expect(result.reused).toBe(false)
    expect(client.createSession).toHaveBeenCalledWith({ chainId: 4160 })
    expect(console.error).toHaveBeenCalledWith('Connecting to the WalletConnect bridge…')
    expect(console.error).toHaveBeenCalledWith('Waiting for your wallet to approve…')
    expect(qrGenerate).toHaveBeenCalledWith('wc:test-uri&algorand=true', { small: true })
    expect(client.transportClose).toHaveBeenCalled()
  })

  it.each([
    ['wrong chain', makeSession({ chainId: 1 }), 'expected Algorand TestNet'],
    ['invalid account', makeSession({ accounts: ['not-an-address'] }), 'no valid Algorand account'],
  ])('removes the session file when the paired session has %s', async (_label, paired, message) => {
    const pending = login({ bridge: 'https://bridge', storagePath: sessionPath })
    // eslint-disable-next-line vitest/valid-expect -- the assertion is awaited after the wallet event triggers the rejection.
    const assertion = expect(pending).rejects.toThrow(message)
    await vi.waitFor(() => {
      expect(lastClient().on).toHaveBeenCalled()
    })
    const client = lastClient()
    client.connectSession = paired
    client.emit('connect', null)

    await assertion
    expect(existsSync(sessionPath)).toBe(false)
    expect(client.transportClose).toHaveBeenCalled()
  })

  it('propagates a wallet rejection', async () => {
    const pending = login({ bridge: 'https://bridge', storagePath: sessionPath })
    // eslint-disable-next-line vitest/valid-expect -- the assertion is awaited after the wallet event triggers the rejection.
    const assertion = expect(pending).rejects.toThrow('User rejected the pairing')
    await vi.waitFor(() => {
      expect(lastClient().on).toHaveBeenCalled()
    })
    lastClient().emit('connect', new Error('User rejected the pairing'))

    await assertion
    expect(lastClient().transportClose).toHaveBeenCalled()
  })

  it('stops when the wallet disconnects during pairing', async () => {
    const pending = login({ bridge: 'https://bridge', storagePath: sessionPath })
    // eslint-disable-next-line vitest/valid-expect -- the assertion is awaited after the wallet event triggers the rejection.
    const assertion = expect(pending).rejects.toThrow('The wallet disconnected')
    await vi.waitFor(() => {
      expect(lastClient().on).toHaveBeenCalled()
    })
    lastClient().emit('disconnect', null)

    await assertion
  })

  it('times out waiting for the wallet approval', async () => {
    vi.useFakeTimers()
    try {
      const pending = login({ bridge: 'https://bridge', storagePath: sessionPath })
      // eslint-disable-next-line vitest/valid-expect -- the assertion is awaited after the wallet event triggers the rejection.
      const assertion = expect(pending).rejects.toThrow('Timed out waiting for the wallet')
      await vi.advanceTimersByTimeAsync(5 * 60_000)

      await assertion
      expect(lastClient().transportClose).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('uses a bridge from the Pera config and the default storage path', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kasakame-home-'))
    vi.stubEnv('HOME', home)
    stubBridgeConfig(['https://bridge-a', 'https://bridge-b'])
    const defaultSessionFile = join(home, '.kasakame', 'walletconnect', 'testnet.json')
    mkdirSync(dirname(defaultSessionFile), { recursive: true })
    writeFileSync(defaultSessionFile, JSON.stringify(makeSession()))

    try {
      const result = await login()

      expect(result.reused).toBe(true)
      expect(walletConnectCtor.mock.calls[0]?.[0]?.bridge).toMatch(/^https:\/\/bridge-/u)
      expect(defaultSessionStoragePath()).toBe(defaultSessionFile)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('falls back to the known bridge when the config is unreachable and logs at debug', async () => {
    setCliLogLevel('debug')
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    vi.stubGlobal(
      'fetch',
      vi.fn<(...args: unknown[]) => unknown>(() => Promise.reject(new Error('offline'))),
    )

    await login({ storagePath: sessionPath })

    expect(walletConnectCtor).toHaveBeenCalledWith(expect.objectContaining({ bridge: 'https://wallet-connect-a.perawallet.app' }))
    expect(console.error).toHaveBeenCalledWith(
      '[cli:debug] wallet.bridge.fallback {"bridge":"https://wallet-connect-a.perawallet.app","reason":"config fetch failed","error":{"name":"Error","message":"offline"}}',
    )
  })

  it('falls back when the config lists no bridges and logs at debug', async () => {
    setCliLogLevel('debug')
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    stubBridgeConfig([])

    await login({ storagePath: sessionPath })

    expect(walletConnectCtor).toHaveBeenCalledWith(expect.objectContaining({ bridge: 'https://wallet-connect-a.perawallet.app' }))
    expect(console.error).toHaveBeenCalledWith(
      '[cli:debug] wallet.bridge.fallback {"bridge":"https://wallet-connect-a.perawallet.app","reason":"empty bridge list"}',
    )
  })

  it('falls back when the config omits the bridge list', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    vi.stubGlobal(
      'fetch',
      vi.fn<(...args: unknown[]) => unknown>(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) })),
    )

    await login({ storagePath: sessionPath })

    expect(walletConnectCtor).toHaveBeenCalledWith(expect.objectContaining({ bridge: 'https://wallet-connect-a.perawallet.app' }))
  })
})

describe('whoami', () => {
  it('returns the stored session without contacting the bridge', () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const fetchMock = vi.fn<(...args: unknown[]) => unknown>()
    vi.stubGlobal('fetch', fetchMock)

    expect(whoami({ storagePath: sessionPath })).toStrictEqual({
      address: ADDRESS,
      walletName: 'Pera Wallet',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns undefined without a session and without creating storage paths', () => {
    const file = join(workDir, 'missing', 'testnet.json')

    expect(whoami({ storagePath: file })).toBeUndefined()
    expect(existsSync(dirname(file))).toBe(false)
  })

  it('returns undefined for a disconnected stored session', () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession({ connected: false })))

    expect(whoami({ storagePath: sessionPath })).toBeUndefined()
  })

  it('uses the default storage path when none is provided', () => {
    const home = mkdtempSync(join(tmpdir(), 'kasakame-home-'))
    vi.stubEnv('HOME', home)
    const file = join(home, '.kasakame', 'walletconnect', 'testnet.json')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(makeSession()))

    try {
      expect(whoami()).toMatchObject({ address: ADDRESS })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('returns undefined for a session from another chain', () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession({ chainId: 1 })))

    expect(whoami({ storagePath: sessionPath })).toBeUndefined()
  })

  it('treats a corrupt session file as empty', () => {
    writeFileSync(sessionPath, 'not json')

    expect(whoami({ storagePath: sessionPath })).toBeUndefined()
  })

  it.each([
    ['a non-object session', 'null'],
    ['a session missing a primitive', JSON.stringify({ ...makeSession(), chainId: undefined })],
    ['a session with a non-string bridge', JSON.stringify({ ...makeSession(), bridge: 123 })],
    ['a session with an http bridge', JSON.stringify(makeSession({ bridge: 'http://insecure.example' }))],
    ['a session with a ws bridge', JSON.stringify(makeSession({ bridge: 'ws://insecure.example' }))],
    ['a session with a malformed bridge', JSON.stringify(makeSession({ bridge: 'not a url' }))],
    ['a session with a non-array accounts field', JSON.stringify({ ...makeSession(), accounts: 'x' })],
    ['a session with a non-string account', JSON.stringify({ ...makeSession(), accounts: [1] })],
    ['a session with empty accounts', JSON.stringify(makeSession({ accounts: [] }))],
    ['a session with an invalid account address', JSON.stringify(makeSession({ accounts: ['not-an-address'] }))],
    ['a session with a non-object meta', JSON.stringify({ ...makeSession(), peerMeta: 5 })],
  ])('treats %s as empty', (_label, contents) => {
    writeFileSync(sessionPath, contents)

    expect(whoami({ storagePath: sessionPath })).toBeUndefined()
  })

  it('accepts a session with null metadata or a non-string peer name', () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession({ clientMeta: null, peerMeta: null })))

    expect(whoami({ storagePath: sessionPath })).toStrictEqual({
      address: ADDRESS,
      walletName: 'WalletConnect wallet',
    })

    writeFileSync(sessionPath, JSON.stringify({ ...makeSession(), peerMeta: { name: 123 } }))

    expect(whoami({ storagePath: sessionPath })).toStrictEqual({
      address: ADDRESS,
      walletName: 'WalletConnect wallet',
    })
  })
})

describe('logout', () => {
  it('disconnects the stored session and removes it', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))

    expect(await logout({ bridge: 'https://bridge', storagePath: sessionPath })).toBe(true)
    expect(lastClient().killSession).toHaveBeenCalled()
    expect(lastClient().transportClose).toHaveBeenCalled()
    expect(whoami({ storagePath: sessionPath })).toBeUndefined()
  })

  it('returns false without a session', async () => {
    expect(await logout({ bridge: 'https://bridge', storagePath: sessionPath })).toBe(false)
    expect(lastClient().killSession).not.toHaveBeenCalled()
  })

  it('removes the local session even when the bridge override is invalid', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))

    await expect(logout({ bridge: 'http://insecure.example', storagePath: sessionPath })).rejects.toThrow('https URL')
    expect(whoami({ storagePath: sessionPath })).toBeUndefined()
  })

  it('removes the local session even when closing the transport fails', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    walletConnectCtor.mockImplementationOnce(function MockBrokenTransport(options: { storage: ISessionStorage }) {
      const client = makeClient(options.storage)
      client.transportClose.mockImplementation(() => {
        throw new Error('transport close failed')
      })
      return client
    })

    await expect(logout({ bridge: 'https://bridge', storagePath: sessionPath })).rejects.toThrow('transport close failed')
    expect(whoami({ storagePath: sessionPath })).toBeUndefined()
  })

  it('uses the default session path when none is provided', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kasakame-home-'))
    vi.stubEnv('HOME', home)
    const file = join(home, '.kasakame', 'walletconnect', 'testnet.json')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(makeSession()))

    try {
      expect(await logout({ bridge: 'https://bridge' })).toBe(true)
      expect(whoami({ storagePath: file })).toBeUndefined()
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('propagates a failed disconnect', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    walletConnectCtor.mockImplementationOnce(function MockFailingWalletConnect(options: { storage: ISessionStorage }) {
      const client = makeClient(options.storage)
      client.killSession.mockRejectedValue(new Error('bridge down'))
      return client
    })

    await expect(logout({ bridge: 'https://bridge', storagePath: sessionPath })).rejects.toThrow('bridge down')
    expect(whoami({ storagePath: sessionPath })).toBeUndefined()
  })

  it('times out a stalled disconnect and still removes the local session', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    walletConnectCtor.mockImplementationOnce(function MockStalledWalletConnect(options: { storage: ISessionStorage }) {
      const client = makeClient(options.storage)
      client.killSession.mockReturnValue(new Promise(() => {}))
      return client
    })

    vi.useFakeTimers()
    try {
      const pending = logout({ bridge: 'https://bridge', storagePath: sessionPath })
      const settled = pending.catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(10_000)

      expect(await settled).toMatchObject({ message: 'Timed out disconnecting the wallet session' })
    } finally {
      vi.useRealTimers()
    }
    expect(whoami({ storagePath: sessionPath })).toBeUndefined()
  })
})

describe('openWalletConnection', () => {
  it('fails without a session and closes the client', async () => {
    await expect(openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })).rejects.toThrow('No active wallet session')
    expect(lastClient().transportClose).toHaveBeenCalled()
  })

  it('closes the client when the stored session is from another chain', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession({ chainId: 1 })))

    await expect(openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })).rejects.toThrow('expected Algorand TestNet')
    expect(lastClient().transportClose).toHaveBeenCalled()
  })

  it('returns a signer that sends algo_signTxn', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const txn = makeTxn()
    const otherTxn = makeTxn(OTHER_ADDRESS)
    const signed = (await signTransactionWithSigner(txn, makeBasicAccountTransactionSigner(ACCOUNT))).blob
    const connection = await openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })
    const client = lastClient()
    client.sendCustomRequest.mockResolvedValue([Buffer.from(signed).toString('base64'), null])

    expect(connection.info.address).toBe(ADDRESS)
    expect(connection.wallet.address).toBe(ADDRESS)
    await expect(connection.wallet.signer([txn, otherTxn], [0])).resolves.toStrictEqual([signed])
    expect(client.sendCustomRequest).toHaveBeenCalledWith({
      method: 'algo_signTxn',
      params: [
        [{ txn: Buffer.from(txn.toByte()).toString('base64') }, { txn: Buffer.from(otherTxn.toByte()).toString('base64'), signers: [] }],
      ],
    })

    await connection.close()
    expect(client.transportClose).toHaveBeenCalled()
  })

  it('accepts byte-array signatures', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const txn = makeTxn()
    const signed = (await signTransactionWithSigner(txn, makeBasicAccountTransactionSigner(ACCOUNT))).blob
    const connection = await openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })
    lastClient().sendCustomRequest.mockResolvedValue([Array.from(signed)])

    await expect(connection.wallet.signer([txn], [0])).resolves.toStrictEqual([signed])
  })

  it('accepts a single signature response', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const txn = makeTxn()
    const signed = (await signTransactionWithSigner(txn, makeBasicAccountTransactionSigner(ACCOUNT))).blob
    const connection = await openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })
    lastClient().sendCustomRequest.mockResolvedValue(Buffer.from(signed).toString('base64'))

    await expect(connection.wallet.signer([txn], [0])).resolves.toStrictEqual([signed])
  })

  it('maps a single signature response to the requested index', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const skipped = makeTxn(OTHER_ADDRESS)
    const txn = makeTxn()
    const signed = (await signTransactionWithSigner(txn, makeBasicAccountTransactionSigner(ACCOUNT))).blob
    const connection = await openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })
    lastClient().sendCustomRequest.mockResolvedValue(Buffer.from(signed).toString('base64'))

    await expect(connection.wallet.signer([skipped, txn], [1])).resolves.toStrictEqual([signed])
  })

  it('rejects a single signature for multiple requested transactions', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const signed = (await signTransactionWithSigner(makeTxn(), makeBasicAccountTransactionSigner(ACCOUNT))).blob
    const connection = await openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })
    lastClient().sendCustomRequest.mockResolvedValue(Buffer.from(signed).toString('base64'))

    await expect(connection.wallet.signer([makeTxn(), makeTxn()], [0, 1])).rejects.toThrow('returned 0 signatures for 2 transactions')
  })

  it('maps a compacted signature array in request order', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const skipped = makeTxn(OTHER_ADDRESS)
    const first = makeTxn()
    const second = makeTxn()
    const firstSigned = (await signTransactionWithSigner(first, makeBasicAccountTransactionSigner(ACCOUNT))).blob
    const secondSigned = (await signTransactionWithSigner(second, makeBasicAccountTransactionSigner(ACCOUNT))).blob
    const connection = await openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })
    lastClient().sendCustomRequest.mockResolvedValue([
      Buffer.from(firstSigned).toString('base64'),
      Buffer.from(secondSigned).toString('base64'),
    ])

    await expect(connection.wallet.signer([skipped, first, second], [1, 2])).resolves.toStrictEqual([firstSigned, secondSigned])
  })

  it('maps a full-group signature array with null gaps', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const skipped = makeTxn(OTHER_ADDRESS)
    const first = makeTxn()
    const second = makeTxn()
    const secondSigned = (await signTransactionWithSigner(second, makeBasicAccountTransactionSigner(ACCOUNT))).blob
    const connection = await openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })
    lastClient().sendCustomRequest.mockResolvedValue([null, null, Buffer.from(secondSigned).toString('base64')])

    await expect(connection.wallet.signer([skipped, first, second], [2])).resolves.toStrictEqual([secondSigned])
  })

  it('propagates a wallet rejection', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const connection = await openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })
    lastClient().sendCustomRequest.mockRejectedValue(new Error('Request rejected by user'))

    await expect(connection.wallet.signer([makeTxn()], [0])).rejects.toThrow('Request rejected by user')
  })

  it('times out a stalled signing request', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const connection = await openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })
    lastClient().sendCustomRequest.mockReturnValue(new Promise(() => {}))

    vi.useFakeTimers()
    try {
      const pending = connection.wallet.signer([makeTxn()], [0])
      const settled = pending.catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(120_000)

      expect(await settled).toMatchObject({ message: 'Timed out waiting for the wallet to sign' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects an unsupported signature payload', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const connection = await openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })
    lastClient().sendCustomRequest.mockResolvedValue([42])

    await expect(connection.wallet.signer([makeTxn()], [0])).rejects.toThrow('unsupported signature payload')
  })

  it('fails when the wallet returns no signatures', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const connection = await openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })
    lastClient().sendCustomRequest.mockResolvedValue([null])

    await expect(connection.wallet.signer([makeTxn()], [0])).rejects.toThrow('returned 0 signatures for 1 transactions')
  })

  it('does not sign transactions from another sender', async () => {
    writeFileSync(sessionPath, JSON.stringify(makeSession()))
    const connection = await openWalletConnection({ bridge: 'https://bridge', storagePath: sessionPath })
    lastClient().sendCustomRequest.mockResolvedValue([null])

    await expect(connection.wallet.signer([makeTxn(OTHER_ADDRESS)], [0])).rejects.toThrow('returned 0 signatures for 1 transactions')
  })
})
