import algosdk from 'algosdk'
import type { FastifyInstance } from 'fastify'
import { authenticate } from '../auth/token.ts'
import { authenticatedAddress, HTTP_BAD_REQUEST, HTTP_NOT_FOUND } from '../http.ts'
import { routeRateLimit, walletRateLimit } from '../rate-limit.ts'
import { getProfile, getPublicProfile, getSettings, upsertProfile, upsertSettings } from './store.ts'

/**
 * Register the public profile, owner profile, and settings endpoints.
 *
 * @param app Fastify instance.
 */
function registerProfileRoutes(app: FastifyInstance): void {
  const walletLimit = walletRateLimit()
  app.get<{ Querystring: { address: unknown } }>('/profiles', { config: { rateLimit: routeRateLimit() } }, async (request, reply) => {
    const { address } = request.query
    if (typeof address !== 'string' || !algosdk.isValidAddress(address)) {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'a valid address is required' })
      return
    }
    const profile = await getPublicProfile(address)
    if (profile === null) {
      await reply.code(HTTP_NOT_FOUND).send({ error: 'profile not found' })
      return
    }
    await reply.send(profile)
  })

  // Owner-only: the email is never part of the public profile response.
  app.get('/profiles/me', { onRequest: authenticate, config: { rateLimit: walletLimit } }, async (request, reply) => {
    const profile = await getProfile(authenticatedAddress(request))
    if (profile === null) {
      await reply.code(HTTP_NOT_FOUND).send({ error: 'profile not found' })
      return
    }
    await reply.send(profile)
  })

  app.put('/profiles', { onRequest: authenticate, config: { rateLimit: walletLimit } }, async (request, reply) => {
    try {
      await reply.send(await upsertProfile(authenticatedAddress(request), request.body))
    } catch {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'invalid profile' })
    }
  })

  app.get('/settings', { onRequest: authenticate, config: { rateLimit: walletLimit } }, async (request) => {
    return getSettings(authenticatedAddress(request))
  })

  app.put('/settings', { onRequest: authenticate, config: { rateLimit: walletLimit } }, async (request, reply) => {
    try {
      await reply.send(await upsertSettings(authenticatedAddress(request), request.body))
    } catch {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'invalid settings' })
    }
  })
}

export { registerProfileRoutes }
