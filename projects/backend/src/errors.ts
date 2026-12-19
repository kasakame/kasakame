import { HTTP_BAD_REQUEST, HTTP_TOO_MANY_REQUESTS } from './http.ts'

/** A malformed request; the global error handler maps it to 400. */
class ValidationError extends Error {
  readonly statusCode = HTTP_BAD_REQUEST
}

/** A rate or quota limit rejection; the global error handler maps it to 429. */
class RateLimitError extends Error {
  readonly statusCode = HTTP_TOO_MANY_REQUESTS
}

/** Pinning failed at the Pinata API (upstream fault); the global error handler maps it to a generic 502. */
class PinningError extends Error {}

export { PinningError, RateLimitError, ValidationError }
