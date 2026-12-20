import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyRequest,
  RawReplyDefaultExpression,
  RawRequestDefaultExpression,
  RawServerDefault,
} from 'fastify'

type BackendApp = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  TypeBoxTypeProvider
>

declare module 'fastify' {
  interface FastifyRequest {
    address?: string | undefined
  }
}

const HTTP_NO_CONTENT = 204
const HTTP_BAD_REQUEST = 400
const HTTP_UNAUTHORIZED = 401
const HTTP_FORBIDDEN = 403
const HTTP_NOT_FOUND = 404
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_INTERNAL_SERVER_ERROR = 500
const HTTP_BAD_GATEWAY = 502
const HTTP_SERVICE_UNAVAILABLE = 503
const STATE_CHANGING_METHODS: ReadonlySet<string> = new Set(['DELETE', 'POST', 'PUT'])

/**
 * Return the authenticated address, rejecting handlers that run without the auth pre-handler.
 *
 * @param request Incoming request.
 * @returns The session address.
 */
function authenticatedAddress(request: FastifyRequest): string {
  /* v8 ignore next - authenticate rejects the request before any protected handler runs. */
  if (request.address === undefined) throw new Error('request is not authenticated')
  return request.address
}

export {
  authenticatedAddress,
  HTTP_BAD_GATEWAY,
  HTTP_BAD_REQUEST,
  HTTP_FORBIDDEN,
  HTTP_INTERNAL_SERVER_ERROR,
  HTTP_NO_CONTENT,
  HTTP_NOT_FOUND,
  HTTP_SERVICE_UNAVAILABLE,
  HTTP_TOO_MANY_REQUESTS,
  HTTP_UNAUTHORIZED,
  STATE_CHANGING_METHODS,
}
export type { BackendApp }
