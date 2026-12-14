/** A malformed request; routes map it to 400 and let every other error reach the 500 handler. */
class ValidationError extends Error {}

/**
 * Keep a validation failure for the route's 400 reply; rethrow anything else for the global handler.
 *
 * @param error Caught error.
 */
function rethrowUnlessValidation(error: unknown): void {
  if (!(error instanceof ValidationError)) throw error
}

export { ValidationError, rethrowUnlessValidation }
