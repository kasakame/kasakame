// Mint a throwaway session token for manual API testing (no wallet needed): export $(node --env-file=.env scripts/mint-token.ts), then curl /me with the bearer token.
import algosdk from 'algosdk'
import { createHash } from 'node:crypto'
import { signEd25519 } from '../src/auth/ed25519.ts'

interface Challenge {
  nonce: string
}

interface Session {
  token: string
}

const base = process.env.BASE_URL ?? 'http://localhost:3001'

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = (await response.json()) as T
  if (!response.ok) throw new Error(`${path} -> ${response.status.toString()}: ${JSON.stringify(json)}`)
  return json
}

function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

const account = algosdk.generateAccount()
const address = account.addr.toString()
const challenge = await post<Challenge>('/auth/challenge', { address })
// Plain JSON suffices: unlike a wallet, the backend hashes the exact bytes it receives rather than a canonified form.
const domain = process.env.APP_DOMAIN ?? 'localhost'
const uri = process.env.APP_URI ?? 'http://localhost:5173'
const data = JSON.stringify({
  domain,
  account_address: address,
  type: 'ed25519',
  uri,
  version: '1',
  statement: 'manual API testing',
  nonce: challenge.nonce,
  'issued-at': new Date().toISOString(),
})
// ARC-60 signing input: sha256(data) || sha256(authenticatorData).
const authenticatorData = createHash('sha256').update(domain).digest()
const toSign = Buffer.concat([createHash('sha256').update(data).digest(), createHash('sha256').update(authenticatorData).digest()])
const verified = await post<Session>('/auth/verify', {
  address,
  data,
  authenticatorData: bytesToBase64(authenticatorData),
  signature: bytesToBase64(signEd25519(toSign, account.sk)),
})

// KEY=value so callers can `export $(node scripts/mint-token.ts)`.
console.log(`TOKEN=${verified.token}`)
