// Hide or unhide one campaign app id in the public browse catalog.
import { parseArgs } from 'node:util'
import type { Pool } from 'pg'
import { isValidCampaignAppId } from '../src/campaign-id.ts'
import { closePool, createPool } from '../src/db.ts'
import { hideCampaign, unhideCampaign } from '../src/moderation/store.ts'
import { loadDatabaseConfig } from '../src/startup.ts'

const USAGE = 'usage: npm run abuse:campaign -- --app-id <appId> --hide|--unhide'

/**
 * Parse the campaign moderation flags.
 *
 * @param argv Arguments after the script path.
 * @returns The decimal app ID and whether to hide it.
 */
function parseCampaignArgs(argv: string[]): { appId: string; hide: boolean } {
  let values: { 'app-id'?: string; hide?: boolean; unhide?: boolean }
  try {
    ;({ values } = parseArgs({
      args: argv,
      options: {
        'app-id': { type: 'string' },
        hide: { type: 'boolean' },
        unhide: { type: 'boolean' },
      },
      strict: true,
      allowPositionals: false,
    }))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    console.error(USAGE)
    process.exit(1)
  }
  const { 'app-id': rawAppId, hide = false, unhide = false } = values
  if (rawAppId === undefined) {
    console.error(USAGE)
    process.exit(1)
  }
  if (hide === unhide) {
    console.error('pass exactly one of --hide or --unhide')
    console.error(USAGE)
    process.exit(1)
  }
  if (!isValidCampaignAppId(rawAppId)) {
    console.error(`invalid app id: ${rawAppId}`)
    process.exit(1)
  }
  return { appId: rawAppId, hide }
}

const { appId, hide } = parseCampaignArgs(process.argv.slice(2))

let failed = false
let pool: Pool | undefined
try {
  pool = createPool(loadDatabaseConfig())
  pool.on('error', (error) => {
    console.error(`postgres pool error: ${error.message}`)
  })
  if (hide) {
    await hideCampaign(appId, pool)
    console.log(`hidden ${appId}`)
  } else {
    await unhideCampaign(appId, pool)
    console.log(`unhidden ${appId}`)
  }
} catch (error) {
  failed = true
  console.error(error instanceof Error ? error.message : String(error))
} finally {
  if (pool !== undefined) await closePool(pool)
}
process.exitCode = failed ? 1 : 0
