import { SECONDS_PER_DAY } from '@kasakame/constants'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { createHash, randomBytes } from 'node:crypto'
import type { Pool } from 'pg'
import { HTTP_UNAUTHORIZED } from '../http.ts'
import type { BackendConfig } from '../startup.ts'

const SESSION_TOKEN_BYTES = 32
const SESSION_TTL_DAYS = 7
const SESSION_TTL_SECONDS = SESSION_TTL_DAYS * SECONDS_PER_DAY
const MS_PER_SECOND = 1_000
const SESSION_TTL_MS = SESSION_TTL_SECONDS * MS_PER_SECOND
const MS_PER_MINUTE = 60_000
const CLEANUP_INTERVAL_MS = MS_PER_MINUTE
const LAST_SEEN_REFRESH_MINUTES = 5
const LAST_SEEN_REFRESH_MS = LAST_SEEN_REFRESH_MINUTES * MS_PER_MINUTE
// Table-wide expired sweeps run at most once per interval instead of on every sign-in.
let lastCleanupAt = 0
const PLAIN_COOKIE_NAME = 'session'
const HOST_COOKIE_NAME = '__Host-session'

interface CookieAttributes {
  path: string
  httpOnly: boolean
  sameSite: 'lax'
  secure: boolean
}

interface SessionCookie {
  name: string
  attributes: CookieAttributes
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function cookiePolicy(config: BackendConfig): SessionCookie {
  const secure = new URL(config.appUri).protocol === 'https:'
  return {
    name: secure ? HOST_COOKIE_NAME : PLAIN_COOKIE_NAME,
    attributes: { path: '/', httpOnly: true, sameSite: 'lax', secure },
  }
}

/**
 * Create an opaque session for an address and return the raw cookie value; only its SHA-256 hash is stored.
 *
 * @param address Wallet address.
 * @param pool Postgres pool.
 * @returns The raw session token.
 */
async function createSession(address: string, pool: Pool): Promise<string> {
  const now = Date.now()
  if (now - lastCleanupAt >= CLEANUP_INTERVAL_MS) {
    lastCleanupAt = now
    await pool.query('DELETE FROM sessions WHERE expires_at <= now()')
  }
  const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url')
  const expiresAt = new Date(now + SESSION_TTL_MS)
  await pool.query('INSERT INTO sessions (token_hash, address, expires_at) VALUES ($1, $2, $3)', [hashToken(token), address, expiresAt])
  return token
}

/**
 * Read the session token from the request cookie matching the configured site.
 *
 * @param request Incoming request.
 * @returns The raw session token, when present.
 */
function readSessionToken(request: FastifyRequest): string | undefined {
  return request.cookies[cookiePolicy(request.server.config).name]
}

/**
 * Attach the session cookie to a reply.
 *
 * @param reply Outgoing reply.
 * @param token Raw session token.
 */
function setSessionCookie(reply: FastifyReply, token: string): void {
  const policy = cookiePolicy(reply.server.config)
  reply.setCookie(policy.name, token, { ...policy.attributes, maxAge: SESSION_TTL_SECONDS })
}

/**
 * Clear the session cookie on a reply.
 *
 * @param reply Outgoing reply.
 */
function clearSessionCookie(reply: FastifyReply): void {
  const policy = cookiePolicy(reply.server.config)
  reply.clearCookie(policy.name, policy.attributes)
}

/**
 * Fastify pre-handler: accepts a live session cookie, refreshes `last_seen_at` when stale, and sets `request.address`, else 401.
 *
 * @param request Incoming request.
 * @param reply Outgoing reply.
 */
async function authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = readSessionToken(request)
  // eslint-disable-next-line security/detect-possible-timing-attacks -- comparing a cookie to undefined leaks no secret.
  if (token === undefined) {
    await reply.code(HTTP_UNAUTHORIZED).send({ error: 'missing session' })
    return
  }
  const tokenHash = hashToken(token)
  const { rows } = await request.server.pool.query<{ address: string; expired: boolean; stale: boolean }>(
    `SELECT address,
            expires_at <= now() AS expired,
            last_seen_at <= now() - ($2 * interval '1 millisecond') AS stale
     FROM sessions
     WHERE token_hash = $1`,
    [tokenHash, LAST_SEEN_REFRESH_MS],
  )
  const [session] = rows
  if (session === undefined || session.expired) {
    if (session !== undefined) {
      await request.server.pool.query('DELETE FROM sessions WHERE token_hash = $1 AND expires_at <= now()', [tokenHash])
    }
    clearSessionCookie(reply)
    await reply.code(HTTP_UNAUTHORIZED).send({ error: 'invalid or expired session' })
    return
  }
  if (session.stale) {
    await request.server.pool.query(
      "UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1 AND last_seen_at <= now() - ($2 * interval '1 millisecond')",
      [tokenHash, LAST_SEEN_REFRESH_MS],
    )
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
