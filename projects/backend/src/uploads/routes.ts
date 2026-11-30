import type { FastifyInstance } from 'fastify'
import { authenticate } from '../auth/token.js'
import { HTTP_BAD_GATEWAY, HTTP_BAD_REQUEST, HTTP_INTERNAL_SERVER_ERROR } from '../http.js'
import { PinningError, pinImage, pinJson, safeFilename } from './pinata.js'

const MAX_UPLOAD_BYTES = 5_242_880

/**
 * Register the image and metadata pinning endpoints.
 *
 * @param app Fastify instance.
 */
function registerUploadRoutes(app: FastifyInstance): void {
  // Raw image bytes (no multipart parser needed); anything else 400s below.
  app.addContentTypeParser(/^image\//u, { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body)
  })

  // Authenticated (Pinata quota); the image/* parser above only runs for that content type, so the Headers generic holds.
  app.post<{ Body: Uint8Array<ArrayBuffer>; Headers: { 'content-type': string }; Querystring: { filename?: unknown } }>(
    '/uploads',
    { preHandler: authenticate, bodyLimit: MAX_UPLOAD_BYTES },
    async (request, reply) => {
      if (!(request.body instanceof Uint8Array)) {
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'an image body is required' })
        return
      }
      try {
        await reply.send({ cid: await pinImage(request.body, request.headers['content-type'], safeFilename(request.query.filename)) })
      } catch (error) {
        request.log.error({ err: error }, 'upload failed')
        if (error instanceof PinningError) {
          await reply.code(HTTP_BAD_GATEWAY).send({ error: 'pinning failed' })
        } else {
          await reply.code(HTTP_INTERNAL_SERVER_ERROR).send({ error: 'upload failed' })
        }
      }
    },
  )

  // Authenticated: pinning spends the platform's Pinata quota.
  app.post<{ Body: { name: unknown; description: unknown; image: unknown; category: unknown } }>(
    '/uploads/metadata',
    { preHandler: authenticate },
    async (request, reply) => {
      const { name, description, image, category } = request.body
      if (
        typeof name !== 'string' ||
        name === '' ||
        typeof image !== 'string' ||
        image === '' ||
        (description !== undefined && typeof description !== 'string') ||
        (category !== undefined && typeof category !== 'string')
      ) {
        await reply.code(HTTP_BAD_REQUEST).send({ error: 'a name and image are required' })
        return
      }
      const metadata: Record<string, string> = { name, image }
      if (description !== undefined && description !== '') metadata.description = description
      if (category !== undefined && category !== '') metadata.category = category
      try {
        await reply.send({ cid: await pinJson(metadata) })
      } catch (error) {
        request.log.error({ err: error }, 'metadata upload failed')
        if (error instanceof PinningError) {
          await reply.code(HTTP_BAD_GATEWAY).send({ error: 'pinning failed' })
        } else {
          await reply.code(HTTP_INTERNAL_SERVER_ERROR).send({ error: 'upload failed' })
        }
      }
    },
  )
}

export { registerUploadRoutes }
