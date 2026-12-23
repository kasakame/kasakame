import { SECONDS_PER_DAY } from '@kasakame/constants'
import type { FastifyReply, FastifyRequest } from 'fastify'
import ipaddr from 'ipaddr.js'
import { RateLimitError } from './errors.ts'
import { authenticatedAddress } from './http.ts'

interface RouteRateLimit {
  max: number
  timeWindow: number
}

const MAX_TRACKED_KEYS = 10_000
const IPV6_PREFIX_HEXTETS = 4
const HEXTET_HEX_DIGITS = 4
const HEX_RADIX = 16
const MS_PER_SECOND = 1_000
const MS_PER_DAY = SECONDS_PER_DAY * MS_PER_SECOND
const UPLOAD_RATE_MESSAGE = 'Too many uploads. Wait a minute and try again.'
const REPORT_RATE_MESSAGE = 'Too many reports. Wait a minute and try again.'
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
 * Build the per-IP limit applied to on-demand catalog sync requests.
 *
 * @returns The catalog sync rate-limit options.
 */
function catalogSyncRateLimit(): RouteRateLimit {
  return { max: 10, timeWindow: 60_000 }
}

/**
 * Build the per-address limit applied to campaign report submissions.
 *
 * @returns The report rate-limit options.
 */
function reportRateLimit(): RouteRateLimit {
  return { max: 5, timeWindow: 60_000 }
}

/**
 * Whole seconds remaining until the next UTC midnight reset (at least 1).
 *
 * @param nowMs Current epoch timestamp in milliseconds.
 * @returns Positive integer seconds for a `Retry-After` header.
 */
function secondsUntilUtcMidnight(nowMs = Date.now()): number {
  return Math.ceil((MS_PER_DAY - (nowMs % MS_PER_DAY)) / MS_PER_SECOND)
}

/**
 * Build the per-IP limit applied before owner-route auth.
 *
 * @returns The owner-route IP rate-limit options.
 */
function ownerIpRateLimit(): RouteRateLimit {
  return { max: 60, timeWindow: 60_000 }
}

/**
 * Collapse an address to its rate-limit key; IPv6 uses the /64 prefix and mapped IPv4 is unwrapped.
 *
 * @param ip Client address.
 * @returns The rate-limit key.
 */
function ipKey(ip: string): string {
  const trimmed = ip.trim()
  let candidate = trimmed
  // ipaddr.js rejects standard [IPv6]:port and IPv4:port forms, so strip those before parsing.
  if (trimmed.startsWith('[')) {
    const closing = trimmed.indexOf(']')
    if (closing === -1) return trimmed
    const suffix = trimmed.slice(closing + 1)
    if (suffix !== '' && !/^:\d+$/u.test(suffix)) return trimmed
    candidate = trimmed.slice(1, closing)
  } else if (!ipaddr.isValid(trimmed)) {
    const colon = trimmed.lastIndexOf(':')
    if (colon !== -1) {
      const host = trimmed.slice(0, colon)
      if (!host.includes(':') && ipaddr.isValid(host) && /^\d+$/u.test(trimmed.slice(colon + 1))) candidate = host
    }
  }
  if (!ipaddr.isValid(candidate)) return trimmed
  const parsed = ipaddr.process(candidate)
  if ('parts' in parsed) {
    return parsed.parts
      .slice(0, IPV6_PREFIX_HEXTETS)
      .map((part) => part.toString(HEX_RADIX).padStart(HEXTET_HEX_DIGITS, '0'))
      .join(':')
  }
  return parsed.toString()
}

/**
 * Attach standard rate-limit headers, including Retry-After when the request is limited.
 *
 * @param reply Fastify reply.
 * @param options Limit values.
 * @param remaining Requests left in the current window.
 * @param resetAfterMs Milliseconds until the window resets.
 * @param limited Whether this request exceeded the limit.
 */
function setRateLimitHeaders(
  reply: FastifyReply,
  options: RouteRateLimit,
  remaining: number,
  resetAfterMs: number,
  limited: boolean,
): void {
  const resetSeconds = String(Math.ceil(resetAfterMs / MS_PER_SECOND))
  reply.header('x-ratelimit-limit', String(options.max))
  reply.header('x-ratelimit-remaining', String(remaining))
  reply.header('x-ratelimit-reset', resetSeconds)
  if (limited) reply.header('retry-after', resetSeconds)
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
      if (window === undefined && windows.size >= maxTracked) {
        // shortcut: a host cycling more than 10k live IPv6 /64s resets the oldest bucket; the global daily cap bounds the damage.
        const oldest = windows.keys().next().value
        /* v8 ignore next - the map is non-empty when size reaches maxTracked. */
        if (oldest !== undefined) windows.delete(oldest)
      } else if (window !== undefined) {
        windows.delete(key)
      }
      const resetAt = now + options.timeWindow
      windows.set(key, { count: 1, resetAt })
      setRateLimitHeaders(reply, options, options.max - 1, resetAt - now, false)
      return
    }
    if (window.count >= options.max) {
      setRateLimitHeaders(reply, options, 0, window.resetAt - now, true)
      throw new RateLimitError(message)
    }
    window.count += 1
    setRateLimitHeaders(reply, options, options.max - window.count, window.resetAt - now, false)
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
  catalogSyncRateLimit,
  createIpRateLimitHook,
  createWalletRateLimitHook,
  ipKey,
  ownerIpRateLimit,
  REPORT_RATE_MESSAGE,
  reportRateLimit,
  ROUTE_RATE_MESSAGE,
  routeRateLimit,
  secondsUntilUtcMidnight,
  UPLOAD_RATE_MESSAGE,
  uploadIpRateLimit,
  uploadRateLimit,
}
