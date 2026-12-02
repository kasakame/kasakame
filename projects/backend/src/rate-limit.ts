interface RouteRateLimit {
  max: number
  timeWindow: number
}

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

export { routeRateLimit, uploadRateLimit }
