import algosdk from 'algosdk'
import type { LightMyRequestResponse } from 'fastify'
import { createHash } from 'node:crypto'
import { Writable } from 'node:stream'
import type { Pool } from 'pg'
import type pino from 'pino'
import sharp from 'sharp'
import { afterAll } from 'vitest'
import { buildApp } from './app.ts'
import { signEd25519 } from './auth/ed25519.ts'
import type { CatalogChain } from './catalog/watcher/chain.ts'
import { closePool, createPool } from './db.ts'
import type { BackendApp } from './http.ts'
import { SAFE_METHODS } from './http.ts'
import { isRecord } from './record.ts'
import type { BackendConfig } from './startup.ts'
import { DEFAULT_CATALOG_STALENESS_THRESHOLD_MS, loadDatabaseConfig } from './startup.ts'

const CID_V0 = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const CID_V1 = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const TEST_POOL_MAX = 10
const TEST_EMAIL_ENCRYPTION_KEY = Buffer.alloc(32, 7)

let sharedPool: Pool | undefined

/**
 * Shared pool for integration specs, closed after each test file.
 *
 * @returns The test Postgres pool.
 */
function testPool(): Pool {
  if (sharedPool === undefined) {
    sharedPool = createPool({ ...loadDatabaseConfig(process.env), dbPoolMax: TEST_POOL_MAX })
    sharedPool.on('error', (error) => {
      process.stderr.write(`postgres pool error: ${error.message}\n`)
    })
    // Each test app adds an idle-error listener to the shared pool.
    sharedPool.setMaxListeners(0)
  }
  return sharedPool
}

/**
 * Build a configuration for tests with fixed deployment settings.
 *
 * @param overrides Field replacements.
 * @returns The test configuration.
 */
function testConfig(overrides: Partial<BackendConfig> = {}): BackendConfig {
  return {
    host: '127.0.0.1',
    port: 3001,
    logLevel: 'silent',
    trustProxy: false,
    databaseUrl: loadDatabaseConfig(process.env).databaseUrl,
    dbPoolMax: TEST_POOL_MAX,
    appDomain: 'localhost',
    appUri: 'http://localhost:5173',
    genesisHash: undefined,
    emailEncryptionKey: TEST_EMAIL_ENCRYPTION_KEY,
    pinataJwt: 'test-jwt',
    pinataApiUrl: 'https://api.pinata.cloud',
    ipfsGateway: 'https://gateway.example/ipfs/',
    catalogStalenessThresholdMs: DEFAULT_CATALOG_STALENESS_THRESHOLD_MS,
    watcher: undefined,
    ...overrides,
  }
}

/**
 * Capture Pino log lines from a stream.
 *
 * @returns Captured chunks and the destination stream.
 */
function captureLogLines(): { lines: string[]; stream: Writable } {
  const lines: string[] = []
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString())
      callback()
    },
  })
  return { lines, stream }
}

/**
 * Parse JSON log lines from captured Pino output.
 *
 * @param output Captured JSON log output.
 * @returns Parsed log records.
 */
function parseLogLines(output: string): Record<string, unknown>[] {
  return output
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const parsed: unknown = JSON.parse(line)
      if (!isRecord(parsed)) throw new Error('log line was not a JSON object')
      return parsed
    })
}

/**
 * Build a Fastify app with injected test config and shared pool.
 *
 * @param overrides Config field replacements.
 * @param logStream Optional Pino destination used by log assertions.
 * @param chain Optional chain reader injected for on-demand catalog sync tests.
 * @returns The Fastify instance.
 */
function testApp(overrides: Partial<BackendConfig> = {}, logStream?: pino.DestinationStream, chain?: CatalogChain): BackendApp {
  const config = testConfig(overrides)
  const app = buildApp({
    config,
    pool: testPool(),
    ...(chain === undefined ? {} : { chain }),
    ...(logStream === undefined ? {} : { logStream }),
  })
  const { origin } = new URL(config.appUri)
  // eslint-disable-next-line @typescript-eslint/unbound-method -- the Proxy invokes the method with the app as receiver.
  const originalInject = app.inject
  // Test clients act like browsers: non-safe requests carry the configured APP_URI Origin unless overridden.
  app.inject = new Proxy(originalInject, {
    apply(target, _thisArg, argArray: unknown[]): Promise<LightMyRequestResponse> {
      const [options] = argArray
      if (isRecord(options)) {
        const method = typeof options['method'] === 'string' ? options['method'].toUpperCase() : 'GET'
        if (!SAFE_METHODS.has(method)) {
          const headers = isRecord(options['headers']) ? options['headers'] : {}
          if (headers['origin'] === undefined) {
            argArray[0] = { ...options, headers: { ...headers, origin } }
          }
        }
      }
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- Reflect.apply is typed as any by the TypeScript lib.
      return Reflect.apply(target, app, argArray) as Promise<LightMyRequestResponse>
    },
  })
  return app
}

afterAll(async () => {
  const pool = sharedPool
  sharedPool = undefined
  if (pool !== undefined) await closePool(pool)
})

/** A generated test account. */
interface Keypair {
  address: string
  sk: Uint8Array
}

/**
 * Generate a test keypair.
 *
 * @returns The address and signing key.
 */
function keypair(): Keypair {
  const account = algosdk.generateAccount()
  return { address: account.addr.toString(), sk: account.sk }
}

/**
 * Base64-encode bytes for request bodies.
 *
 * @param bytes Raw bytes.
 * @returns The base64 string.
 */
function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

/**
 * Minimal SIWA request carrying the challenge nonce; plain stringify suffices because the backend hashes the received bytes.
 *
 * @param nonce Challenge nonce from `createChallenge`.
 * @param address Signer address.
 * @param domain Deployment domain.
 * @param uri Deployment URI.
 * @returns SIWA JSON string.
 */
function siwaData(nonce: string, address: string, domain = 'localhost', uri = 'http://localhost:5173'): string {
  return JSON.stringify({
    domain,
    chain_id: 'algorand:testnet',
    account_address: address,
    type: 'ed25519',
    uri,
    version: '1',
    statement: 'test sign-in',
    nonce,
    'issued-at': new Date().toISOString(),
  })
}

/**
 * ARC-60 test signature: ed25519 over sha256(data) || sha256(authenticatorData).
 *
 * @param data Exact SIWA JSON string that was signed.
 * @param sk Signing secret key.
 * @param domain Domain hashed into the authenticator data.
 * @returns Base64 authenticator data and signature.
 */
function arc60Sign(data: string, sk: Uint8Array, domain = 'localhost'): { authenticatorData: string; signature: string } {
  const authenticatorData = createHash('sha256').update(domain).digest()
  const toSign = new Uint8Array([...createHash('sha256').update(data).digest(), ...createHash('sha256').update(authenticatorData).digest()])
  return { authenticatorData: bytesToBase64(authenticatorData), signature: bytesToBase64(signEd25519(toSign, sk)) }
}

/**
 * Sign in through the ARC-60 route and return the Cookie header pair for the new session.
 *
 * @param app Fastify instance.
 * @param address Signer address; generated when omitted.
 * @param sk Signing key; generated with the address when omitted.
 * @returns The `name=value` cookie pair.
 */
async function sessionCookie(app: BackendApp, address?: string, sk?: Uint8Array): Promise<string> {
  const account = address === undefined || sk === undefined ? keypair() : { address, sk }
  const challenge = await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address: account.address } })
  const { nonce } = challenge.json<{ nonce: string }>()
  const data = siwaData(nonce, account.address)
  const { authenticatorData, signature } = arc60Sign(data, account.sk)
  const verified = await app.inject({
    method: 'POST',
    url: '/auth/verify',
    payload: { address: account.address, data, authenticatorData, signature },
  })
  const rawSetCookie = verified.headers['set-cookie']
  const setCookie = Array.isArray(rawSetCookie) ? rawSetCookie[0] : rawSetCookie
  const cookie = setCookie?.split(';')[0]
  if (verified.statusCode !== 200 || cookie === undefined) throw new Error('test sign-in failed')
  return cookie
}

/**
 * Build a signed login payment for the transaction proof path; plain object assembly suffices because the backend checks the received bytes.
 *
 * @param nonce Challenge nonce from `createChallenge`.
 * @param address Signer address (sender and receiver).
 * @param sk Signing secret key.
 * @param overrides Optional field replacements for negative tests.
 * @param overrides.amount Payment amount (default zero).
 * @param overrides.receiver Payment receiver (default the sender).
 * @param overrides.closeTo Close-out target (absent by default).
 * @param overrides.rekeyTo Rekey target (absent by default).
 * @param overrides.note Note text (default the login note for the nonce).
 * @param overrides.fee Transaction fee (default zero).
 * @param overrides.firstValid First valid round (default 1).
 * @param overrides.lastValid Last valid round (default 1001).
 * @param overrides.group Assign the transaction to a one-transaction group.
 * @param overrides.lease Give the transaction a lease.
 * @param overrides.genesisHash Genesis hash (default 32 zero bytes).
 * @returns Base64 signed transaction bytes.
 */
function loginPaymentBlob(
  nonce: string,
  address: string,
  sk: Uint8Array,
  overrides: {
    amount?: bigint
    receiver?: string
    closeTo?: string
    rekeyTo?: string
    note?: string
    fee?: bigint
    firstValid?: bigint
    lastValid?: bigint
    group?: boolean
    lease?: boolean
    genesisHash?: Uint8Array
  } = {},
): string {
  const txn = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
    sender: address,
    receiver: overrides.receiver ?? address,
    amount: overrides.amount ?? BigInt(0),
    ...(overrides.closeTo === undefined ? {} : { closeRemainderTo: overrides.closeTo }),
    ...(overrides.rekeyTo === undefined ? {} : { rekeyTo: overrides.rekeyTo }),
    note: new TextEncoder().encode(overrides.note ?? `kasakame login localhost ${nonce}`),
    suggestedParams: {
      fee: overrides.fee ?? BigInt(0),
      minFee: BigInt(1000),
      flatFee: true,
      firstValid: overrides.firstValid ?? BigInt(1),
      lastValid: overrides.lastValid ?? BigInt(1001),
      genesisID: 'testnet-v1.0',
      genesisHash: overrides.genesisHash ?? new Uint8Array(32),
    },
  })
  if (overrides.group === true) algosdk.assignGroupID([txn])
  if (overrides.lease === true) Object.assign(txn, { lease: new Uint8Array(32).fill(1) })
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- fixtures use explicit fees, so the deprecation's flat-fee rationale does not apply.
  return bytesToBase64(algosdk.signTransaction(txn, sk).blob)
}

/**
 * Generate a small cover image for upload tests.
 *
 * @param format Output format.
 * @returns The encoded bytes.
 */
async function coverBytes(format: 'png' | 'jpeg' | 'webp' | 'gif' = 'png'): Promise<Buffer> {
  const image = sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
  if (format === 'jpeg') return image.jpeg().toBuffer()
  if (format === 'webp') return image.webp().toBuffer()
  if (format === 'gif') return image.gif().toBuffer()
  return image.png().toBuffer()
}

/**
 * Clear auth, upload quota, and abuse state between tests.
 */
async function resetUploadState(): Promise<void> {
  const pool = testPool()
  await pool.query('DELETE FROM auth_nonces')
  await pool.query('DELETE FROM sessions')
  await pool.query('DELETE FROM upload_quotas')
  await pool.query('DELETE FROM upload_global_quotas')
  await pool.query('DELETE FROM uploaded_cids')
  await pool.query('DELETE FROM blocked_addresses')
  await pool.query('DELETE FROM takedown_cids')
  await pool.query('DELETE FROM campaign_reports')
}

export {
  arc60Sign,
  bytesToBase64,
  captureLogLines,
  CID_V0,
  CID_V1,
  coverBytes,
  keypair,
  loginPaymentBlob,
  parseLogLines,
  resetUploadState,
  sessionCookie,
  siwaData,
  testApp,
  testConfig,
  testPool,
}
export type { Keypair }
