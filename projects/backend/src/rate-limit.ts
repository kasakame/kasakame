import type { FastifyReply, FastifyRequest } from 'fastify'
import { HTTP_TOO_MANY_REQUESTS } from './http.ts'

interface RateLimitOptions {
  message?: string
  windowMs?: number
  max?: number
}

type RateLimitHandler = (request: FastifyRequest, reply: FastifyReply) => Promise<void>

/**
 * Build a per-IP fixed-window limiter for a route group.
 *
 * @param options Response message and optional window and cap.
 * @param options.message Response message on 429.
 * @param options.windowMs Window length in milliseconds.
 * @param options.max Requests allowed per window.
 * @returns Fastify pre-handler.
 */
function createRateLimiter({ message = 'too many requests', windowMs = 60_000, max = 30 }: RateLimitOptions = {}): RateLimitHandler {
  // shortcut: per-process fixed window, move to a shared store when the backend runs multiple instances
  const hits = new Map<string, { count: number; resetAt: number }>()
  let lastSweep = 0
  return async (request, reply) => {
    const now = Date.now()
    if (now - lastSweep >= windowMs) {
      for (const [key, hit] of hits) {
        if (hit.resetAt <= now) hits.delete(key)
      }
      lastSweep = now
    }
    const hit = hits.get(request.ip)
    if (hit === undefined || hit.resetAt <= now) {
      hits.set(request.ip, { count: 1, resetAt: now + windowMs })
      return
    }
    if (hit.count >= max) {
      await reply.code(HTTP_TOO_MANY_REQUESTS).send({ error: message })
      return
    }
    hit.count += 1
  }
}

export { createRateLimiter }
