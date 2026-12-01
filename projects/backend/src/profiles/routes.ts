import type { FastifyInstance } from 'fastify'
import { authenticate } from '../auth/token.ts'
import { authenticatedAddress, HTTP_BAD_REQUEST, HTTP_NOT_FOUND } from '../http.ts'
import { routeRateLimit } from '../rate-limit.ts'
import { getProfile, getPublicProfile, getSettings, upsertProfile, upsertSettings } from './store.ts'

/**
 * Register the public profile, owner profile, and settings endpoints.
 *
 * @param app Fastify instance.
 */
function registerProfileRoutes(app: FastifyInstance): void {
  app.get<{ Querystring: { address: unknown } }>('/profiles', async (request, reply) => {
    const { address } = request.query
    if (typeof address !== 'string' || address === '') {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'address is required' })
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
  app.get('/profiles/me', { preHandler: authenticate, config: { rateLimit: routeRateLimit() } }, async (request, reply) => {
    const profile = await getProfile(authenticatedAddress(request))
    if (profile === null) {
      await reply.code(HTTP_NOT_FOUND).send({ error: 'profile not found' })
      return
    }
    await reply.send(profile)
  })

  app.put('/profiles', { preHandler: authenticate, config: { rateLimit: routeRateLimit() } }, async (request, reply) => {
    try {
      await reply.send(await upsertProfile(authenticatedAddress(request), request.body))
    } catch {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'invalid profile' })
    }
  })

  app.get('/settings', { preHandler: authenticate, config: { rateLimit: routeRateLimit() } }, async (request) => {
    return getSettings(authenticatedAddress(request))
  })

  app.put('/settings', { preHandler: authenticate, config: { rateLimit: routeRateLimit() } }, async (request, reply) => {
    try {
      await reply.send(await upsertSettings(authenticatedAddress(request), request.body))
    } catch {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'invalid settings' })
    }
  })
}

export { registerProfileRoutes }
