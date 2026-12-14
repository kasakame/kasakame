import type { FastifyReply, FastifyRequest } from 'fastify'
import { authenticatedAddress, HTTP_TOO_MANY_REQUESTS } from './http.ts'

interface RouteRateLimit {
  max: number
  timeWindow: number
}

const MAX_TRACKED_KEYS = 10_000
const IPV6_HEXTETS = 8
const IPV6_PREFIX_HEXTETS = 4
const HEXTET_HEX_DIGITS = 4
const UPLOAD_RATE_MESSAGE = 'Too many uploads. Wait a minute and try again.'
const ROUTE_RATE_MESSAGE = 'Too many requests. Wait a minute and try again.'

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
 * Build the per-IP limit applied before profile auth.
 *
 * @returns The profile IP rate-limit options.
 */
function profileIpRateLimit(): RouteRateLimit {
  return { max: 60, timeWindow: 60_000 }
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

// @fastify/rate-limit enforces one limiter per request, so the IP + wallet pair needs a second in-memory window.
/**
 * Build an in-memory fixed-window limiter keyed per request, with bounded state.
 *
 * @param options Limit values.
 * @param keyFor Rate-limit key for a request.
 * @param message Error message returned when the limit is exceeded.
 * @param maxTracked Maximum number of windows kept in memory.
 * @returns An onRequest hook.
 */
function createKeyRateLimitHook(
  options: RouteRateLimit,
  keyFor: (request: FastifyRequest) => string,
  message: string,
  maxTracked = MAX_TRACKED_KEYS,
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  const windows = new Map<string, { count: number; resetAt: number }>()
  return async (request, reply) => {
    const now = Date.now()
    const key = keyFor(request)
    const window = windows.get(key)
    if (window === undefined || now >= window.resetAt) {
      if (windows.size >= maxTracked) {
        // shortcut: a host cycling more than 10k live IPv6 /64s resets the oldest bucket; the global daily cap bounds the damage.
        const oldest = windows.keys().next().value
        /* v8 ignore next - the map is non-empty when size reaches maxTracked. */
        if (oldest !== undefined) windows.delete(oldest)
      }
      windows.set(key, { count: 1, resetAt: now + options.timeWindow })
      return
    }
    if (window.count >= options.max) {
      await reply.code(HTTP_TOO_MANY_REQUESTS).send({ statusCode: HTTP_TOO_MANY_REQUESTS, error: 'Too Many Requests', message })
      return
    }
    window.count += 1
  }
}

/**
 * Build an in-memory per-IP limiter.
 *
 * @param options Limit values.
 * @param message Error message returned when the limit is exceeded.
 * @param maxTracked Maximum number of IP windows kept in memory.
 * @returns An onRequest hook.
 */
function createIpRateLimitHook(
  options: RouteRateLimit,
  message: string,
  maxTracked?: number,
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  return createKeyRateLimitHook(options, (request) => ipKey(request.ip), message, maxTracked)
}

/**
 * Build an in-memory per-wallet limiter.
 *
 * @param options Limit values.
 * @param message Error message returned when the limit is exceeded.
 * @returns An onRequest hook.
 */
function createWalletRateLimitHook(
  options: RouteRateLimit,
  message: string,
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  return createKeyRateLimitHook(options, (request) => authenticatedAddress(request), message)
}

export {
  createIpRateLimitHook,
  createWalletRateLimitHook,
  ipKey,
  profileIpRateLimit,
  ROUTE_RATE_MESSAGE,
  routeRateLimit,
  UPLOAD_RATE_MESSAGE,
  uploadIpRateLimit,
  uploadRateLimit,
}
