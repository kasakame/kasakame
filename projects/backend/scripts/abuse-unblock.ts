// Unblock an uploader so their wallet can sign in and upload again.
import algosdk from 'algosdk'
import { parseArgs } from 'node:util'
import type { Pool } from 'pg'
import { closePool, createPool } from '../src/db.ts'
import { loadDatabaseConfig } from '../src/startup.ts'
import { unblockAddress } from '../src/uploads/abuse.ts'

const USAGE = 'usage: npm run abuse:unblock -- --address <address>'

/**
 * Parse the unblock command-line flags.
 *
 * @param argv Arguments after the script path.
 * @returns The address to unblock.
 */
function parseUnblockArgs(argv: string[]): { address: string } {
  let values: { address?: string }
  try {
    ;({ values } = parseArgs({
      args: argv,
      options: { address: { type: 'string' } },
      strict: true,
      allowPositionals: false,
    }))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    console.error(USAGE)
    process.exit(1)
  }
  if (values.address === undefined) {
    console.error(USAGE)
    process.exit(1)
  }
  return { address: values.address }
}

const { address } = parseUnblockArgs(process.argv.slice(2))
if (!algosdk.isValidAddress(address)) {
  console.error(`invalid address: ${address}`)
  process.exit(1)
}

let failed = false
let pool: Pool | undefined
try {
  pool = createPool(loadDatabaseConfig())
  pool.on('error', (error) => {
    console.error(`postgres pool error: ${error.message}`)
  })
  await unblockAddress(address, pool)
  console.log(`unblocked ${address}`)
} catch (error) {
  failed = true
  console.error(error instanceof Error ? error.message : String(error))
} finally {
  if (pool !== undefined) await closePool(pool)
}
process.exitCode = failed ? 1 : 0
