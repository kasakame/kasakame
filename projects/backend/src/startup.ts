import { appDomain, appUri, assertGenesisHash, assertSessionSecret } from './auth/config.ts'
import { pool } from './db.ts'
import { pinataJwt } from './uploads/pinata.ts'

/**
 * Validate every required setting before the server listens.
 */
function assertStartupConfig(): void {
  assertSessionSecret()
  assertGenesisHash()
  appDomain()
  appUri()
  pool()
  pinataJwt()
}

export { assertStartupConfig }
