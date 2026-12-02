import type { FastifyRequest } from 'fastify'

declare module 'fastify' {
  interface FastifyRequest {
    address?: string | undefined
  }
}

const HTTP_NO_CONTENT = 204
const HTTP_BAD_REQUEST = 400
const HTTP_UNAUTHORIZED = 401
const HTTP_NOT_FOUND = 404
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_INTERNAL_SERVER_ERROR = 500
const HTTP_BAD_GATEWAY = 502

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

/**
 * Narrow an unknown value to a plain record, rejecting null, arrays, and primitives.
 *
 * @param value Value to check.
 * @returns True for non-null, non-array objects.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export {
  authenticatedAddress,
  HTTP_BAD_GATEWAY,
  HTTP_BAD_REQUEST,
  HTTP_INTERNAL_SERVER_ERROR,
  HTTP_NO_CONTENT,
  HTTP_NOT_FOUND,
  HTTP_TOO_MANY_REQUESTS,
  HTTP_UNAUTHORIZED,
  isRecord,
}
