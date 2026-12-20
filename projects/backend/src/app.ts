import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify'
import Fastify from 'fastify'
import { randomUUID } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import type { Pool } from 'pg'
import { registerAuthRoutes } from './auth/routes.ts'
import { closePool } from './db.ts'
import { PinningError } from './errors.ts'
import type { BackendApp } from './http.ts'
import {
  HTTP_BAD_GATEWAY,
  HTTP_BAD_REQUEST,
  HTTP_FORBIDDEN,
  HTTP_INTERNAL_SERVER_ERROR,
  HTTP_SERVICE_UNAVAILABLE,
  STATE_CHANGING_METHODS,
} from './http.ts'
import { registerModerationRoutes } from './moderation/routes.ts'
import { registerProfileRoutes } from './profiles/routes.ts'
import { createIpRateLimitHook, ipKey, ROUTE_RATE_MESSAGE, routeRateLimit } from './rate-limit.ts'
import { isRecord } from './record.ts'
import { addSchemaFormats, HealthOkSchema, HealthUnavailableSchema } from './schemas.ts'
import type { BackendConfig } from './startup.ts'
import { registerUploadRoutes } from './uploads/routes.ts'

const REQUEST_ID_HEADER = 'x-request-id'
const REQUEST_ID_PATTERN = /^[\w.:-]{1,128}$/u
const CORS_MAX_AGE_SECONDS = 600
const CORS_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
const CORS_ALLOWED_HEADERS = ['content-type', 'x-request-id']
const CORS_EXPOSED_HEADERS = ['retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'x-request-id']
const LOG_REDACTED = '[Redacted]'
const LOG_SENSITIVE_FIELDS = new Set([
  'email',
  'verification_token',
  'verificationToken',
  'verification_token_hash',
  'verificationTokenHash',
  'token',
  'token_hash',
  'tokenHash',
])
/** Pino redaction path for request cookies; structured email and token fields use LOG_FORMATTERS. */
export const LOG_REDACT_PATHS = ['req.headers.cookie']

type LogContainer = Record<string, unknown> | unknown[]

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
}

function redactLogValue(value: unknown, seen: WeakSet<LogContainer>): unknown {
  if (Array.isArray(value)) {
    if (seen.has(value)) return LOG_REDACTED
    seen.add(value)
    return value.map((item) => redactLogValue(item, seen))
  }
  if (!isPlainRecord(value)) return value
  if (seen.has(value)) return LOG_REDACTED
  seen.add(value)
  return redactLogRecord(value, seen)
}

function redactLogRecord(value: Record<string, unknown>, seen: WeakSet<LogContainer>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, nested] of Object.entries(value)) {
    result[key] = LOG_SENSITIVE_FIELDS.has(key) ? LOG_REDACTED : redactLogValue(nested, seen)
  }
  return result
}

/**
 * Redact one top-level Pino log object.
 *
 * @param object Top-level Pino log object.
 * @returns A redacted clone safe for serialization.
 */
function redactTopLevel(object: Record<string, unknown>): Record<string, unknown> {
  const seen = new WeakSet<LogContainer>()
  seen.add(object)
  return redactLogRecord(object, seen)
}

/** Pino formatter that redacts email and verification-token fields at any depth. */
export const LOG_FORMATTERS = { log: redactTopLevel }

declare module 'fastify' {
  interface FastifyInstance {
    config: BackendConfig
    pool: Pool
  }
}

interface AppOptions {
  config: BackendConfig
  pool: Pool
}

/**
 * Accept a client correlation ID when safe, otherwise generate a UUID.
 *
 * @param headers Incoming request headers.
 * @returns The request ID.
 */
export function requestIdFrom(headers: IncomingHttpHeaders): string {
  const header = headers[REQUEST_ID_HEADER]
  const candidate = Array.isArray(header) ? header[0] : header
  const trimmed = candidate?.trim() ?? ''
  return REQUEST_ID_PATTERN.test(trimmed) ? trimmed : randomUUID()
}

/**
 * Build the Fastify application with injected config and pool.
 *
 * @param options Runtime dependencies.
 * @param options.config Backend configuration.
 * @param options.pool Postgres pool.
 * @returns The configured Fastify instance (not yet listening).
 */
export function buildApp({ config, pool }: AppOptions): BackendApp {
  const app = Fastify({
    logger: { level: config.logLevel, redact: LOG_REDACT_PATHS, formatters: LOG_FORMATTERS },
    trustProxy: config.trustProxy,
    genReqId: (request) => requestIdFrom(request.headers),
    ajv: { onCreate: addSchemaFormats, customOptions: { coerceTypes: false } },
  }).withTypeProvider<TypeBoxTypeProvider>()

  app.decorate('config', config)
  app.decorate('pool', pool)
  const onPoolError = (error: Error): void => {
    app.log.error({ err: error }, 'postgres pool error')
  }
  pool.on('error', onPoolError)
  app.addHook('onClose', async () => {
    try {
      await closePool(pool)
    } finally {
      pool.off('error', onPoolError)
    }
  })

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof PinningError) {
      request.log.error({ err: error }, 'pinning failed')
      reply.code(HTTP_BAD_GATEWAY).send({ error: 'pinning failed' })
      return
    }
    if (error.statusCode !== undefined && error.statusCode >= HTTP_BAD_REQUEST && error.statusCode < HTTP_INTERNAL_SERVER_ERROR) {
      reply.code(error.statusCode).send({ error: error.message })
      return
    }
    request.log.error({ err: error }, 'request failed')
    reply.code(HTTP_INTERNAL_SERVER_ERROR).send({ error: 'internal server error' })
  })

  const frontendOrigin = new URL(config.appUri).origin

  app.register(cookie)
  app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'none'"],
        'frame-ancestors': ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'no-referrer' },
  })
  app.register(cors, {
    origin: [frontendOrigin],
    credentials: true,
    methods: CORS_METHODS,
    allowedHeaders: CORS_ALLOWED_HEADERS,
    exposedHeaders: CORS_EXPOSED_HEADERS,
    maxAge: CORS_MAX_AGE_SECONDS,
    cacheControl: CORS_MAX_AGE_SECONDS,
  })

  const readiness = async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await pool.query('SELECT 1')
      return { status: 'ok' }
    } catch (error) {
      request.log.error({ err: error }, 'health check failed')
      return reply.code(HTTP_SERVICE_UNAVAILABLE).send({ status: 'unavailable' })
    }
  }
  const healthLimit = createIpRateLimitHook(routeRateLimit(), ROUTE_RATE_MESSAGE)

  // Per-route limits need the plugin loaded before the routes register.
  app.register(async (scope) => {
    scope.addHook('onRequest', async (request, reply) => {
      if (!STATE_CHANGING_METHODS.has(request.method)) return
      if (request.headers.origin !== frontendOrigin) {
        await reply.code(HTTP_FORBIDDEN).send({ error: 'origin not allowed' })
      }
    })
    await scope.register(rateLimit, { global: false, keyGenerator: (request) => ipKey(request.ip) })
    registerAuthRoutes(scope)
    registerModerationRoutes(scope)
    registerProfileRoutes(scope)
    registerUploadRoutes(scope)
    scope.get('/health/live', { schema: { response: { 200: HealthOkSchema } } }, () => {
      return { status: 'ok' }
    })
    scope.get(
      '/health/ready',
      { onRequest: healthLimit, schema: { response: { 200: HealthOkSchema, 503: HealthUnavailableSchema } } },
      readiness,
    )
    scope.get('/health', { onRequest: healthLimit, schema: { response: { 200: HealthOkSchema, 503: HealthUnavailableSchema } } }, readiness)
  })

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-request-id', request.id)
    if (reply.getHeader('cache-control') === undefined) {
      reply.header('cache-control', 'no-store')
    }
    return payload
  })

  return app
}
