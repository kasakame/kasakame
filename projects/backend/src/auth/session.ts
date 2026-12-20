import type { FastifyReply, FastifyRequest } from 'fastify'
import { createHash, randomBytes } from 'node:crypto'
import type { Pool } from 'pg'
import { HTTP_UNAUTHORIZED } from '../http.ts'
import type { BackendConfig } from '../startup.ts'

const SESSION_TOKEN_BYTES = 32
const SECONDS_PER_DAY = 86_400
const SESSION_TTL_DAYS = 7
const SESSION_TTL_SECONDS = SESSION_TTL_DAYS * SECONDS_PER_DAY
const MS_PER_SECOND = 1_000
const SESSION_TTL_MS = SESSION_TTL_SECONDS * MS_PER_SECOND
const PLAIN_COOKIE_NAME = 'session'
const HOST_COOKIE_NAME = '__Host-session'
const SECURE_COOKIE_NAME = '__Secure-session'

interface CookieAttributes {
  path: string
  httpOnly: boolean
  sameSite: 'lax'
  secure: boolean
  domain?: string
}

interface SessionCookie {
  name: string
  attributes: CookieAttributes
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function cookiePolicy(request: FastifyRequest, config: BackendConfig): SessionCookie {
  const siteUrl = new URL(config.appUri)
  const siteHost = siteUrl.hostname
  const secure = siteUrl.protocol === 'https:'
  const domain = request.hostname.toLowerCase().endsWith(`.${siteHost}`) ? siteHost : undefined
  const attributes: CookieAttributes = { path: '/', httpOnly: true, sameSite: 'lax', secure }
  if (domain !== undefined) attributes.domain = domain
  let name = PLAIN_COOKIE_NAME
  if (secure) name = domain === undefined ? HOST_COOKIE_NAME : SECURE_COOKIE_NAME
  return { name, attributes }
}

/**
 * Create an opaque session for an address and return the raw cookie value; only its SHA-256 hash is stored.
 *
 * @param address Wallet address.
 * @param pool Postgres pool.
 * @returns The raw session token.
 */
async function createSession(address: string, pool: Pool): Promise<string> {
  await pool.query('DELETE FROM sessions WHERE expires_at <= now()')
  const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url')
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS)
  await pool.query('INSERT INTO sessions (token_hash, address, expires_at) VALUES ($1, $2, $3)', [hashToken(token), address, expiresAt])
  return token
}

/**
 * Read the session token from the request cookie matching the configured site.
 *
 * @param request Incoming request.
 * @param config Backend configuration.
 * @returns The raw session token, when present.
 */
function readSessionToken(request: FastifyRequest, config: BackendConfig): string | undefined {
  return request.cookies[cookiePolicy(request, config).name]
}

/**
 * Attach the session cookie to a reply.
 *
 * @param request Incoming request.
 * @param reply Outgoing reply.
 * @param token Raw session token.
 */
function setSessionCookie(request: FastifyRequest, reply: FastifyReply, token: string): void {
  const policy = cookiePolicy(request, request.server.config)
  reply.setCookie(policy.name, token, { ...policy.attributes, maxAge: SESSION_TTL_SECONDS })
}

/**
 * Clear the session cookie on a reply.
 *
 * @param request Incoming request.
 * @param reply Outgoing reply.
 */
function clearSessionCookie(request: FastifyRequest, reply: FastifyReply): void {
  const policy = cookiePolicy(request, request.server.config)
  reply.clearCookie(policy.name, policy.attributes)
}

/**
 * Fastify pre-handler: accepts a live session cookie, updates `last_seen_at`, and sets `request.address`, else 401.
 *
 * @param request Incoming request.
 * @param reply Outgoing reply.
 */
async function authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = readSessionToken(request, request.server.config)
  // eslint-disable-next-line security/detect-possible-timing-attacks -- comparing a cookie to undefined leaks no secret.
  if (token === undefined) {
    await reply.code(HTTP_UNAUTHORIZED).send({ error: 'missing session' })
    return
  }
  const tokenHash = hashToken(token)
  const { rows } = await request.server.pool.query<{ address: string }>(
    'UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1 AND expires_at > now() RETURNING address',
    [tokenHash],
  )
  const [session] = rows
  if (session === undefined) {
    await revokeSession(token, request.server.pool)
    clearSessionCookie(request, reply)
    await reply.code(HTTP_UNAUTHORIZED).send({ error: 'invalid or expired session' })
    return
  }
  // eslint-disable-next-line require-atomic-updates -- the request object belongs to this handler invocation.
  request.address = session.address
}

/**
 * Revoke one session by its raw cookie token.
 *
 * @param token Raw session token.
 * @param pool Postgres pool.
 */
async function revokeSession(token: string, pool: Pool): Promise<void> {
  await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)])
}

/**
 * Revoke every session for an address.
 *
 * @param address Wallet address.
 * @param pool Postgres pool.
 */
async function revokeAllSessions(address: string, pool: Pool): Promise<void> {
  await pool.query('DELETE FROM sessions WHERE address = $1', [address])
}

export { authenticate, clearSessionCookie, createSession, readSessionToken, revokeAllSessions, revokeSession, setSessionCookie }
