import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import type swaggerPlugin from '@fastify/swagger'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyBaseLogger, FastifyError, FastifyReply, FastifyRequest } from 'fastify'
import Fastify from 'fastify'
import { randomUUID } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import type { Pool } from 'pg'
import type pino from 'pino'
import { registerAuthRoutes } from './auth/routes.ts'
import { registerCatalogRoutes } from './catalog/routes.ts'
import { createCatalogSyncer } from './catalog/sync.ts'
import type { CatalogChain } from './catalog/watcher/chain.ts'
import { fetchCampaignMetadata } from './catalog/watcher/metadata.ts'
import { closePool } from './db.ts'
import { PinningError } from './errors.ts'
import type { BackendApp } from './http.ts'
import {
  HTTP_BAD_GATEWAY,
  HTTP_BAD_REQUEST,
  HTTP_FORBIDDEN,
  HTTP_INTERNAL_SERVER_ERROR,
  HTTP_SERVICE_UNAVAILABLE,
  SAFE_METHODS,
} from './http.ts'
import { createLogger } from './log-redaction.ts'
import { registerModerationRoutes } from './moderation/routes.ts'
import { registerProfileRoutes } from './profiles/routes.ts'
import { createIpRateLimitHook, ipKey, ROUTE_RATE_MESSAGE, routeRateLimit } from './rate-limit.ts'
import { addSchemaFormats, HealthOkSchema, HealthUnavailableSchema } from './schemas.ts'
import type { BackendConfig } from './startup.ts'
import { registerUploadRoutes } from './uploads/routes.ts'

const REQUEST_ID_HEADER = 'x-request-id'
const REQUEST_ID_PATTERN = /^[\w.:-]{1,128}$/u
const CORS_MAX_AGE_SECONDS = 600
const CORS_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
const CORS_ALLOWED_HEADERS = ['content-type', 'x-request-id']
const CORS_EXPOSED_HEADERS = ['retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'x-request-id']

declare module 'fastify' {
  interface FastifyInstance {
    config: BackendConfig
    pool: Pool
  }
}

interface AppOptions {
  config: BackendConfig
  pool: Pool
  chain?: CatalogChain | undefined
  logStream?: pino.DestinationStream
  swaggerPlugin?: typeof swaggerPlugin | undefined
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
 * @param options.chain Optional chain reader used for on-demand catalog sync.
 * @param options.logStream Optional Pino destination, used by tests to capture log output.
 * @param options.swaggerPlugin Optional `@fastify/swagger` plugin used by the OpenAPI spec generator.
 * @returns The configured Fastify instance (not yet listening).
 */
export function buildApp({ config, pool, chain, logStream, swaggerPlugin }: AppOptions): BackendApp {
  const logger: FastifyBaseLogger = createLogger(config.logLevel, logStream)
  const app = Fastify({
    loggerInstance: logger,
    trustProxy: config.trustProxy,
    genReqId: (request) => requestIdFrom(request.headers),
    ajv: { onCreate: addSchemaFormats, customOptions: { coerceTypes: false } },
  }).withTypeProvider<TypeBoxTypeProvider>()

  if (swaggerPlugin !== undefined) {
    app.register(swaggerPlugin, {
      openapi: {
        openapi: '3.0.3',
        info: { title: 'KasaKame backend API', version: '0.0.1' },
      },
    })
  }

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

  app.addHook('onRequest', async (request, reply) => {
    if (SAFE_METHODS.has(request.method)) return
    if (request.headers.origin !== frontendOrigin) {
      await reply.code(HTTP_FORBIDDEN).send({ error: 'origin not allowed' })
    }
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
  const catalogSyncer =
    chain === undefined
      ? undefined
      : createCatalogSyncer({
          pool,
          chain,
          metadata: (uri, signal) => fetchCampaignMetadata(uri, config.ipfsGateway, signal),
          log: app.log,
        })

  // Per-route limits need the plugin loaded before the routes register.
  app.register(async (scope) => {
    await scope.register(rateLimit, { global: false, keyGenerator: (request) => ipKey(request.ip) })
    registerAuthRoutes(scope)
    registerCatalogRoutes(scope, catalogSyncer)
    registerModerationRoutes(scope)
    registerProfileRoutes(scope)
    await registerUploadRoutes(scope)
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
