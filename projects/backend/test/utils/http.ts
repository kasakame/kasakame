import algosdk from 'algosdk'
import { createHash, createPrivateKey, sign } from 'node:crypto'
import { APP_DOMAIN, APP_ORIGIN, APP_URI } from './server.ts'

const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')
const ED25519_SEED_BYTES = 32

/** A generated Algorand test account. */
interface TestAccount {
  address: string
  sk: Uint8Array
}

/** Result of a real ARC-60 sign-in over HTTP. */
interface SessionResult {
  cookie: string
  setCookie: string
  status: number
}

/** Options for posting JSON to the backend over HTTP. */
interface PostJsonOptions {
  cookie?: string
  headers?: Record<string, string>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

function signEd25519(message: Uint8Array, sk: Uint8Array): Uint8Array {
  const key = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(sk.subarray(0, ED25519_SEED_BYTES))]),
    format: 'der',
    type: 'pkcs8',
  })
  return sign(null, Buffer.from(message), key)
}

/**
 * Generate a wallet keypair for real HTTP authentication.
 *
 * @returns The Algorand address and signing key.
 */
function keypair(): TestAccount {
  const account = algosdk.generateAccount()
  return { address: account.addr.toString(), sk: account.sk }
}

/**
 * Parse a JSON response body as an object.
 *
 * @param response Fetch response.
 * @returns The parsed JSON object.
 */
async function readJsonObject(response: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await response.json()
  if (!isRecord(parsed)) throw new Error('expected a JSON object response')
  return parsed
}

/**
 * Extract a required string property from a parsed JSON object.
 *
 * @param body Parsed JSON object.
 * @param key Property name.
 * @returns The string value.
 */
function readStringField(body: Record<string, unknown>, key: string): string {
  const value = body[key]
  if (typeof value !== 'string') throw new Error(`expected string field ${key}`)
  return value
}

/**
 * Parse a JSON string into an unknown value for exact assertions.
 *
 * @param text Raw JSON text.
 * @returns The parsed value.
 */
function parseJson(text: string): unknown {
  return JSON.parse(text) as unknown
}

/**
 * Fetch a backend route with the configured app Origin unless explicitly overridden.
 *
 * @param baseUrl Backend base URL.
 * @param path Route path and query string.
 * @param init Fetch options.
 * @returns The raw fetch response.
 */
async function apiFetch(baseUrl: string, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (!headers.has('origin')) headers.set('origin', APP_ORIGIN)
  return fetch(`${baseUrl}${path}`, { ...init, headers })
}

/**
 * Post a JSON body with the configured app Origin and optional session cookie.
 *
 * @param baseUrl Backend base URL.
 * @param path Route path.
 * @param payload JSON-serializable body.
 * @param options Optional cookie and extra headers.
 * @returns The raw fetch response.
 */
async function postJson(baseUrl: string, path: string, payload: unknown, options: PostJsonOptions = {}): Promise<Response> {
  const headers = new Headers({ 'content-type': 'application/json', ...options.headers })
  if (options.cookie !== undefined) headers.set('cookie', options.cookie)
  return apiFetch(baseUrl, path, { method: 'POST', headers, body: JSON.stringify(payload) })
}

/**
 * Run the real ARC-60 challenge/verify flow and return the session cookie.
 *
 * @param baseUrl Backend base URL.
 * @param account Wallet keypair.
 * @returns The cookie pair, raw Set-Cookie header, and verify status.
 */
async function signIn(baseUrl: string, account: TestAccount): Promise<SessionResult> {
  const challenge = await postJson(baseUrl, '/auth/challenge', { address: account.address })
  const nonce = readStringField(await readJsonObject(challenge), 'nonce')
  const data = JSON.stringify({
    domain: APP_DOMAIN,
    chain_id: 'algorand:testnet',
    account_address: account.address,
    type: 'ed25519',
    uri: APP_URI,
    version: '1',
    statement: 'test sign-in',
    nonce,
    'issued-at': new Date().toISOString(),
  })
  const authenticatorData = createHash('sha256').update(APP_DOMAIN).digest()
  const toSign = Buffer.concat([createHash('sha256').update(data).digest(), createHash('sha256').update(authenticatorData).digest()])
  const verified = await postJson(baseUrl, '/auth/verify', {
    address: account.address,
    data,
    authenticatorData: bytesToBase64(authenticatorData),
    signature: bytesToBase64(signEd25519(toSign, account.sk)),
  })
  const [setCookie] = verified.headers.getSetCookie()
  const verifiedBody = await verified.text()
  if (verified.status !== 200 || setCookie === undefined) {
    throw new Error(`sign-in failed with status ${String(verified.status)}: ${verifiedBody}`)
  }
  const [cookie] = setCookie.split(';')
  if (!cookie?.startsWith('session=')) {
    throw new Error(`unexpected session cookie: ${setCookie}`)
  }
  return { cookie, setCookie, status: verified.status }
}

export { apiFetch, keypair, parseJson, postJson, readJsonObject, readStringField, signIn }
