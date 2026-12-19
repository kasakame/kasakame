// Takedown an abusive uploader: block the address, unpin CIDs from Pinata, and record the audit trail.
import algosdk from 'algosdk'
import type { Pool } from 'pg'
import { isCid } from '../src/cid.ts'
import { closePool, createPool } from '../src/db.ts'
import { requiredEnv } from '../src/env.ts'
import { loadDatabaseConfig } from '../src/startup.ts'
import type { TakedownStatus } from '../src/uploads/abuse.ts'
import { blockAddress, recordTakedown } from '../src/uploads/abuse.ts'
import { unpinCid } from '../src/uploads/pinata.ts'

/**
 * Every value passed after `--name`, in order.
 *
 * @param name Flag name without the leading dashes.
 * @returns Flag values.
 */
function flagValues(name: string): string[] {
  const values: string[] = []
  for (const [index, argument] of process.argv.entries()) {
    if (argument === `--${name}`) {
      const [value] = process.argv.slice(index + 1)
      if (value !== undefined) values.push(value)
    }
  }
  return values
}

const [address] = flagValues('address')
const [reason] = flagValues('reason')
const cids = flagValues('cid')

if (address === undefined || reason === undefined) {
  console.error('usage: npm run abuse:takedown -- --address <address> --reason <reason> [--cid <cid> ...]')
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
