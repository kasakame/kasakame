// Takedown an abusive uploader: block the address, unpin CIDs from Pinata, and record the audit trail.
import algosdk from 'algosdk'
import { isCid } from '../src/cid.ts'
import { closePool } from '../src/db.ts'
import type { TakedownStatus } from '../src/uploads/abuse.ts'
import { blockAddress, recordTakedown } from '../src/uploads/abuse.ts'
import { pinataJwt, unpinCid } from '../src/uploads/pinata.ts'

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
try {
  if (cids.length > 0) {
    pinataJwt()
  }
  await blockAddress(address, reason)
  console.log(`blocked ${address}`)
  for (const cid of cids) {
    let status: TakedownStatus
    try {
      status = await unpinCid(cid)
      console.log(`${status === 'unpinned' ? 'unpinned' : 'already unpinned'} ${cid}`)
    } catch (error) {
      status = 'failed'
      failed = true
      console.error(`unpin failed for ${cid}: ${error instanceof Error ? error.message : String(error)}`)
    }
    try {
      await recordTakedown(address, cid, reason, status)
    } catch (error) {
      failed = true
      console.error(`audit write failed for ${cid}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
} catch (error) {
  failed = true
  console.error(error instanceof Error ? error.message : String(error))
} finally {
  await closePool()
}
process.exitCode = failed ? 1 : 0
