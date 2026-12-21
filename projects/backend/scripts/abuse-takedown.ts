// Takedown an abusive uploader: block the address, unpin CIDs from Pinata, and record the audit trail.
import algosdk from 'algosdk'
import { parseArgs } from 'node:util'
import type { Pool } from 'pg'
import { isCid } from '../src/cid.ts'
import { closePool, createPool } from '../src/db.ts'
import { requiredEnv } from '../src/env.ts'
import { loadDatabaseConfig, parsePinataApiUrl } from '../src/startup.ts'
import type { TakedownStatus } from '../src/uploads/abuse.ts'
import { blockAddress, listUploadedCids, recordTakedown } from '../src/uploads/abuse.ts'
import { unpinCid } from '../src/uploads/pinata.ts'

const USAGE = 'usage: npm run abuse:takedown -- --address <address> --reason <reason> [--cid <cid> ... | --all]'

/**
 * Parse the takedown command-line flags.
 *
 * @param argv Arguments after the script path.
 * @returns The address, reason, CIDs, and all flag.
 */
function parseTakedownArgs(argv: string[]): { address: string; reason: string; cids: string[]; all: boolean } {
  let values: { address?: string; reason?: string; cid?: string[]; all?: boolean }
  try {
    ;({ values } = parseArgs({
      args: argv,
      options: {
        address: { type: 'string' },
        reason: { type: 'string' },
        cid: { type: 'string', multiple: true },
        all: { type: 'boolean' },
      },
      strict: true,
      allowPositionals: false,
    }))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    console.error(USAGE)
    process.exit(1)
  }
  const { address, reason, cid, all } = values
  const trimmedReason = reason?.trim()
  if (address === undefined || trimmedReason === undefined || trimmedReason === '') {
    console.error(USAGE)
    process.exit(1)
  }
  return { address, reason: trimmedReason, cids: cid ?? [], all: all ?? false }
}

const { address, reason, cids, all } = parseTakedownArgs(process.argv.slice(2))
if (all && cids.length > 0) {
  console.error('--all cannot be combined with --cid')
  console.error(USAGE)
  process.exit(1)
}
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
  const target =
    all || cids.length > 0 ? { jwt: requiredEnv('PINATA_JWT'), apiUrl: parsePinataApiUrl(process.env.PINATA_API_URL) } : undefined
  pool = createPool(loadDatabaseConfig())
  pool.on('error', (error) => {
    console.error(`postgres pool error: ${error.message}`)
  })
  await blockAddress(address, reason, pool)
  console.log(`blocked ${address}`)
  if (target !== undefined) {
    const targets = all ? await listUploadedCids(address, pool) : cids
    if (all && targets.length === 0) console.log(`no recorded uploads for ${address}`)
    for (const cid of targets) {
      let status: TakedownStatus
      try {
        status = await unpinCid(cid, target)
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
