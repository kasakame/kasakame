// Takedown an abusive uploader: block the address, unpin CIDs from Pinata, and record the audit trail.
import algosdk from 'algosdk'
import { parseArgs } from 'node:util'
import type { Pool } from 'pg'
import { isCid } from '../src/cid.ts'
import { closePool, createPool } from '../src/db.ts'
import { requiredEnv } from '../src/env.ts'
import { loadDatabaseConfig } from '../src/startup.ts'
import type { TakedownStatus } from '../src/uploads/abuse.ts'
import { blockAddress, recordTakedown } from '../src/uploads/abuse.ts'
import { unpinCid } from '../src/uploads/pinata.ts'

const USAGE = 'usage: npm run abuse:takedown -- --address <address> --reason <reason> [--cid <cid> ...]'

/**
 * Parse the takedown command-line flags.
 *
 * @param argv Arguments after the script path.
 * @returns The address, reason, and CIDs.
 */
function parseTakedownArgs(argv: string[]): { address: string; reason: string; cids: string[] } {
  let values: { address?: string; reason?: string; cid?: string[] }
  try {
    ;({ values } = parseArgs({
      args: argv,
      options: {
        address: { type: 'string' },
        reason: { type: 'string' },
        cid: { type: 'string', multiple: true },
      },
      strict: true,
      allowPositionals: false,
    }))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    console.error(USAGE)
    process.exit(1)
  }
  const { address, reason, cid } = values
  if (address === undefined || reason === undefined) {
    console.error(USAGE)
    process.exit(1)
  }
  return { address, reason, cids: cid ?? [] }
}

const { address, reason, cids } = parseTakedownArgs(process.argv.slice(2))
if (!algosdk.isValidAddress(address)) {
  console.error(`invalid address: ${address}`)
  process.exit(1)
}
for (const cid of cids) {
  if (!isCid(cid)) {
    console.error(`invalid CID: ${cid}`)
    process.exit(1)
  }
}

let failed = false
let pool: Pool | undefined
try {
  const jwt = cids.length > 0 ? requiredEnv('PINATA_JWT') : undefined
  pool = createPool(loadDatabaseConfig())
  pool.on('error', (error) => {
    console.error(`postgres pool error: ${error.message}`)
  })
  await blockAddress(address, reason, pool)
  console.log(`blocked ${address}`)
  if (jwt !== undefined) {
    for (const cid of cids) {
      let status: TakedownStatus
      try {
        status = await unpinCid(cid, jwt)
        console.log(`${status === 'unpinned' ? 'unpinned' : 'already unpinned'} ${cid}`)
      } catch (error) {
        status = 'failed'
        failed = true
        console.error(`unpin failed for ${cid}: ${error instanceof Error ? error.message : String(error)}`)
      }
      try {
        await recordTakedown(address, cid, reason, status, pool)
      } catch (error) {
        failed = true
        console.error(`audit write failed for ${cid}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
} catch (error) {
  failed = true
  console.error(error instanceof Error ? error.message : String(error))
} finally {
  if (pool !== undefined) await closePool(pool)
}
process.exitCode = failed ? 1 : 0
