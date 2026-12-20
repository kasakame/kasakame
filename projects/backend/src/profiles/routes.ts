import type { FastifyReply, FastifyRequest } from 'fastify'
import { ownerGuards } from '../auth/guards.ts'
import type { BackendApp } from '../http.ts'
import { authenticatedAddress, HTTP_FORBIDDEN, HTTP_NO_CONTENT, HTTP_NOT_FOUND } from '../http.ts'
import { routeRateLimit } from '../rate-limit.ts'
import {
  BatchProfileQuerySchema,
  ErrorResponseSchema,
  NoContentSchema,
  PrivateProfileResponseSchema,
  ProfileBodySchema,
  ProfileQuerySchema,
  PublicProfileResponseSchema,
  PublicProfilesResponseSchema,
  SettingsBodySchema,
  SettingsResponseSchema,
} from '../schemas.ts'
import { isAddressBlocked } from '../uploads/abuse.ts'
import { createEmailCipher } from './contacts.ts'
import { deleteAccountData, getProfile, getPublicProfile, getPublicProfiles, getSettings, upsertProfile, upsertSettings } from './store.ts'

const PROFILE_BODY_LIMIT = 8_192
const SETTINGS_BODY_LIMIT = 1_024

/**
 * Reject profile edits from blocked addresses after authentication.
 *
 * @param request Incoming request.
 * @param reply Outgoing reply.
 */
async function rejectBlockedProfileEdit(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (await isAddressBlocked(authenticatedAddress(request), request.server.pool)) {
    await reply.code(HTTP_FORBIDDEN).send({ error: 'profile edits are disabled for this address' })
  }
}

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

  app.get(
    '/profiles/batch',
    {
      config: { rateLimit: routeRateLimit() },
      schema: { querystring: BatchProfileQuerySchema, response: { 200: PublicProfilesResponseSchema } },
    },
    async (request) => {
      const { addresses } = request.query
      const list = Array.isArray(addresses) ? addresses : [addresses]
      const uniqueAddresses = [...new Set(list)]
      return { profiles: await getPublicProfiles(uniqueAddresses, pool) }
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
      onRequest: [...ownerGuards(), rejectBlockedProfileEdit],
      bodyLimit: PROFILE_BODY_LIMIT,
      schema: { body: ProfileBodySchema, response: { 200: PrivateProfileResponseSchema } },
    },
    async (request) => upsertProfile(authenticatedAddress(request), request.body, pool, cipher),
  )

  app.delete(
    '/profiles/me',
    {
      onRequest: ownerGuards(),
      schema: { response: { 204: NoContentSchema } },
    },
    async (request, reply) => {
      await deleteAccountData(authenticatedAddress(request), pool)
      await reply.code(HTTP_NO_CONTENT).send(null)
    },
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
