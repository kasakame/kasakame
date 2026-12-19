import algosdk from 'algosdk'
import type { FastifyInstance } from 'fastify'
import { ownerGuards } from '../auth/guards.ts'
import { rethrowUnlessValidation } from '../errors.ts'
import { authenticatedAddress, HTTP_BAD_REQUEST, HTTP_NOT_FOUND } from '../http.ts'
import { routeRateLimit } from '../rate-limit.ts'
import { getProfile, getPublicProfile, getSettings, upsertProfile, upsertSettings } from './store.ts'

/**
 * Register the public profile, owner profile, and settings endpoints.
 *
 * @param app Fastify instance.
 */
function registerProfileRoutes(app: FastifyInstance): void {
  const { pool } = app
  app.get<{ Querystring: { address: unknown } }>('/profiles', { config: { rateLimit: routeRateLimit() } }, async (request, reply) => {
    const { address } = request.query
    if (typeof address !== 'string' || !algosdk.isValidAddress(address)) {
      await reply.code(HTTP_BAD_REQUEST).send({ error: 'a valid address is required' })
      return
    }
    const profile = await getPublicProfile(address, pool)
    if (profile === null) {
      await reply.code(HTTP_NOT_FOUND).send({ error: 'profile not found' })
      return
    }
    await reply.send(profile)
  })

  // Owner-only: the email is never part of the public profile response.
  app.get(
    '/profiles/me',
    {
      onRequest: ownerGuards(),
    },
    async (request, reply) => {
      const profile = await getProfile(authenticatedAddress(request), pool)
      if (profile === null) {
        await reply.code(HTTP_NOT_FOUND).send({ error: 'profile not found' })
        return
      }
      await reply.send(profile)
    },
  )

  app.put(
    '/profiles',
    {
      onRequest: ownerGuards(),
    },
    async (request, reply) => {
      try {
        await reply.send(await upsertProfile(authenticatedAddress(request), request.body, pool))
      } catch (error) {
        rethrowUnlessValidation(error)
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'invalid profile' })
      }
    },
  )

  app.get(
    '/settings',
    {
      onRequest: ownerGuards(),
    },
    async (request) => {
      return getSettings(authenticatedAddress(request), pool)
    },
  )

  app.put(
    '/settings',
    {
      onRequest: ownerGuards(),
    },
    async (request, reply) => {
      try {
        await reply.send(await upsertSettings(authenticatedAddress(request), request.body, pool))
      } catch (error) {
        rethrowUnlessValidation(error)
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'invalid settings' })
      }
    },
  )
}

export { registerProfileRoutes }
