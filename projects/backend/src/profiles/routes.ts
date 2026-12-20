import { ownerGuards } from '../auth/guards.ts'
import type { BackendApp } from '../http.ts'
import { authenticatedAddress, HTTP_NOT_FOUND } from '../http.ts'
import { routeRateLimit } from '../rate-limit.ts'
import {
  ErrorResponseSchema,
  PrivateProfileResponseSchema,
  ProfileBodySchema,
  ProfileQuerySchema,
  PublicProfileResponseSchema,
  SettingsBodySchema,
  SettingsResponseSchema,
} from '../schemas.ts'
import { createEmailCipher } from './contacts.ts'
import { getProfile, getPublicProfile, getSettings, upsertProfile, upsertSettings } from './store.ts'

const PROFILE_BODY_LIMIT = 8_192
const SETTINGS_BODY_LIMIT = 1_024

/**
 * Register the public profile, owner profile, and settings endpoints.
 *
 * @param app Fastify instance.
 */
function registerProfileRoutes(app: BackendApp): void {
  const { config, pool } = app
  const cipher = createEmailCipher(config.emailEncryptionKey)

  app.get(
    '/profiles',
    {
      config: { rateLimit: routeRateLimit() },
      schema: { querystring: ProfileQuerySchema, response: { 200: PublicProfileResponseSchema, 404: ErrorResponseSchema } },
    },
    async (request, reply) => {
      const profile = await getPublicProfile(request.query.address, pool)
      if (profile === null) {
        await reply.code(HTTP_NOT_FOUND).send({ error: 'profile not found' })
        return
      }
      await reply.send(profile)
    },
  )

  // Owner-only: the email is never part of the public profile response.
  app.get(
    '/profiles/me',
    {
      onRequest: ownerGuards(),
      schema: { response: { 200: PrivateProfileResponseSchema, 404: ErrorResponseSchema } },
    },
    async (request, reply) => {
      const profile = await getProfile(authenticatedAddress(request), pool, cipher)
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
      bodyLimit: PROFILE_BODY_LIMIT,
      schema: { body: ProfileBodySchema, response: { 200: PrivateProfileResponseSchema } },
    },
    async (request) => upsertProfile(authenticatedAddress(request), request.body, pool, cipher),
  )

  app.get(
    '/settings',
    {
      onRequest: ownerGuards(),
      schema: { response: { 200: SettingsResponseSchema } },
    },
    async (request) => getSettings(authenticatedAddress(request), pool),
  )

  app.put(
    '/settings',
    {
      onRequest: ownerGuards(),
      bodyLimit: SETTINGS_BODY_LIMIT,
      schema: { body: SettingsBodySchema, response: { 200: SettingsResponseSchema } },
    },
    async (request) => upsertSettings(authenticatedAddress(request), request.body, pool),
  )
}

export { registerProfileRoutes }
