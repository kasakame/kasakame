import type { FastifyReply, FastifyRequest } from 'fastify'
import { SignJWT, jwtVerify } from 'jose'
import { HTTP_UNAUTHORIZED } from '../http.ts'

const TOKEN_TTL = '7d'
const TOKEN_ISSUER = 'kasakame'

/**
 * Issue a session JWT for an address. Single place minting tokens for both proof paths.
 *
 * @param address Verified Algorand address.
 * @param sessionSecret Session signing secret.
 * @returns Session JWT (Bearer token, seven days).
 */
function issueSessionToken(address: string, sessionSecret: Uint8Array): Promise<string> {
  return new SignJWT({ address })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(TOKEN_TTL)
    .setIssuer(TOKEN_ISSUER)
    .sign(sessionSecret)
}

/**
 * Fastify pre-handler: accepts a valid session JWT and sets `request.address`, else 401.
 *
 * @param request Incoming request.
 * @param reply Outgoing reply.
 */
async function authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const header = request.headers.authorization
  const token = header?.startsWith('Bearer ') === true ? header.slice('Bearer '.length) : undefined
  // eslint-disable-next-line security/detect-possible-timing-attacks -- comparing a token to undefined leaks no secret.
  if (token === undefined) {
    await reply.code(HTTP_UNAUTHORIZED).send({ error: 'missing token' })
    return
  }
  try {
    const { payload } = await jwtVerify(token, request.server.config.sessionSecret, {
      issuer: TOKEN_ISSUER,
      algorithms: ['HS256'],
    })
    if (typeof payload.address !== 'string' || payload.address === '') {
      throw new Error('token has no address')
    }
    // eslint-disable-next-line require-atomic-updates -- the request object belongs to this handler invocation.
    request.address = payload.address
  } catch {
    await reply.code(HTTP_UNAUTHORIZED).send({ error: 'invalid token' })
  }
}

export { authenticate, issueSessionToken }
