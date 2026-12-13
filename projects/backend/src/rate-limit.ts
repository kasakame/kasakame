import type { FastifyReply, FastifyRequest } from 'fastify'
import { authenticatedAddress, HTTP_TOO_MANY_REQUESTS } from './http.ts'

interface RouteRateLimit {
  max: number
  timeWindow: number
}

interface WalletRateLimit extends RouteRateLimit {
  keyGenerator: (request: FastifyRequest) => string
}

const MAX_TRACKED_IPS = 10_000
const IPV6_HEXTETS = 8
const IPV6_PREFIX_HEXTETS = 4
const HEXTET_HEX_DIGITS = 4

/**
 * Build the per-route limit applied to the auth and profile routes.
 *
 * @returns The route `config.rateLimit` value.
 */
function routeRateLimit(): RouteRateLimit {
  return { max: 30, timeWindow: 60_000 }
}

/**
 * Build the per-address limit applied to both upload routes.
 *
 * @returns The upload rate-limit options.
 */
function uploadRateLimit(): RouteRateLimit {
  return { max: 10, timeWindow: 60_000 }
}

/**
 * Build the per-IP limit applied alongside the per-address upload limit.
 *
 * @returns The upload IP rate-limit options.
 */
function uploadIpRateLimit(): RouteRateLimit {
  return { max: 30, timeWindow: 60_000 }
}

/**
 * Build a route limit keyed by the authenticated wallet.
 *
 * @returns The wallet-keyed route `config.rateLimit` value.
 */
function walletRateLimit(): WalletRateLimit {
  return { ...routeRateLimit(), keyGenerator: (request) => authenticatedAddress(request) }
}

/**
 * The body returned when an upload rate limit is exceeded.
 *
 * @param statusCode HTTP status.
 * @returns The error body.
 */
function tooManyUploadsBody(statusCode: number): Record<string, unknown> {
  return { statusCode, error: 'Too Many Requests', message: 'Too many uploads. Wait a minute and try again.' }
}

/**
 * Collapse an address to its rate-limit key; IPv6 uses the /64 prefix.
 *
 * @param ip Client address.
 * @returns The rate-limit key.
 */
function ipKey(ip: string): string {
  if (!ip.includes(':')) return ip
  if (ip.startsWith('::ffff:') && ip.includes('.')) return ip.slice('::ffff:'.length)
  const [head = '', tail] = ip.split('::')
  const headParts = head === '' ? [] : head.split(':')
  const tailParts = tail === undefined || tail === '' ? [] : tail.split(':')
  const missing = Math.max(0, IPV6_HEXTETS - headParts.length - tailParts.length)
  const parts = [...headParts, ...Array.from({ length: missing }, () => '0'), ...tailParts]
  return parts
    .slice(0, IPV6_PREFIX_HEXTETS)
    .map((part) => part.padStart(HEXTET_HEX_DIGITS, '0').toLowerCase())
    .join(':')
}

/**
 * Build an in-memory rate limiter keyed per request, with bounded state.
 *
 * @param options Limit values.
 * @param keyFor Rate-limit key for a request.
 * @param maxTracked Maximum number of windows kept in memory.
 * @returns An onRequest hook.
 */
function createKeyRateLimitHook(
  options: RouteRateLimit,
  keyFor: (request: FastifyRequest) => string,
  maxTracked = MAX_TRACKED_IPS,
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  const windows = new Map<string, { count: number; resetAt: number }>()
  return async (request, reply) => {
    const now = Date.now()
    const key = keyFor(request)
    const window = windows.get(key)
    if (window === undefined || now >= window.resetAt) {
      if (windows.size >= maxTracked) {
        const oldest = windows.keys().next().value
        /* v8 ignore next - the map is non-empty when size reaches maxTracked. */
        if (oldest !== undefined) windows.delete(oldest)
      }
      windows.set(key, { count: 1, resetAt: now + options.timeWindow })
      return
    }
    if (window.count >= options.max) {
      await reply.code(HTTP_TOO_MANY_REQUESTS).send(tooManyUploadsBody(HTTP_TOO_MANY_REQUESTS))
      return
    }
    window.count += 1
  }
}

/**
 * Build an in-memory per-IP upload limiter.
 *
 * @param options Limit values.
 * @param maxTracked Maximum number of IP windows kept in memory.
 * @returns An onRequest hook.
 */
function createIpRateLimitHook(
  options: RouteRateLimit,
  maxTracked?: number,
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  return createKeyRateLimitHook(options, (request) => ipKey(request.ip), maxTracked)
}

/**
 * Build an in-memory per-wallet upload limiter.
 *
 * @param options Limit values.
 * @returns An onRequest hook.
 */
function createWalletRateLimitHook(options: RouteRateLimit): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  return createKeyRateLimitHook(options, (request) => authenticatedAddress(request))
}

export { createIpRateLimitHook, createWalletRateLimitHook, ipKey, routeRateLimit, uploadIpRateLimit, uploadRateLimit, walletRateLimit }
