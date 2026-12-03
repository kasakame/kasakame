import { SdkError } from '@kasakame/sdk'
import type { TransactionSigner } from 'algosdk'
import algosdk, { getApplicationAddress } from 'algosdk'
import fs from 'node:fs'
import path from 'node:path'
import { fetchChainTimestamp } from '../src/lib/algorand'
import type { CampaignViewModel } from '../src/lib/campaign'
import { fetchCampaign } from '../src/lib/campaign'
import { fetchPledges, fetchSpends } from '../src/lib/claimtree'
import { formatAlgo } from '../src/lib/format'
import type { BackerLeaf, WalletSession } from '../src/lib/transaction'
import { cancelPledge, claim, deleteCampaign, refund } from '../src/lib/transaction'
import { appIdFromEnv } from '../src/utils/network/getAlgoClientConfigs'

/**
 * Reclaim demo/test campaign funds: route by on-chain state (claim when funded, refund/cancel when failed/open), then Registry `unregister()` + creator `delete()`, reusing the UI's transaction flows.
 *
 * @example
 * npm run reclaim -- [appId...]
 * # Mnemonics come from ../../contracts/.env.testnet: set -a; source ../contracts/.env.testnet; set +a
 * # With no app ids, falls back to the TestNet seed state file (`npm run seed:testnet`); override with SEED_STATE_PATH.
 */

const SEED_STATE_PATH = process.env.SEED_STATE_PATH ?? path.resolve(process.cwd(), '../contracts/scripts/demo/.seed-state.testnet.json')

interface LiveLeaf extends BackerLeaf {
  backer: string
}

interface ReclaimContext {
  sessions: Map<string, WalletSession>
  vaultId: bigint
  vaultAddress: string
  now: bigint
  report: (message: string) => void
  leftover: (message: string) => void
}

function decodeMnemonic(value: string): ReturnType<typeof algosdk.mnemonicToSecretKey> | undefined {
  try {
    return algosdk.mnemonicToSecretKey(value)
  } catch {
    return undefined
  }
}

function knownSessions(): Map<string, WalletSession> {
  const sessions = new Map<string, WalletSession>()
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.endsWith('_MNEMONIC') || value === undefined || value === '') continue
    const account = decodeMnemonic(value)
    // Not an Algo25 phrase (e.g. the 24-word Pera DEPLOYER_MNEMONIC) - no session needed for it here.
    if (account === undefined) continue
    const address = account.addr.toString()
    const signer: TransactionSigner = algosdk.makeBasicAccountTransactionSigner(account)
    sessions.set(address, { address, signer })
  }
  return sessions
}

function targetAppIds(): bigint[] {
  const fromArgs = process.argv.slice(2).map((arg) => BigInt(arg))
  if (fromArgs.length > 0) return fromArgs
  if (!fs.existsSync(SEED_STATE_PATH)) {
    throw new Error('Pass app ids or seed:testnet first (no .seed-state.testnet.json found).')
  }
  const state = JSON.parse(fs.readFileSync(SEED_STATE_PATH, 'utf8')) as { campaigns: { appId: string }[] }
  return state.campaigns.map((entry) => BigInt(entry.appId))
}

async function reclaimApp(appId: bigint, ctx: ReclaimContext): Promise<void> {
  const id = appId.toString()
  let campaign: CampaignViewModel
  try {
    campaign = await fetchCampaign(appId, ctx.now)
  } catch (error) {
    if (!(error instanceof SdkError && error.type === 'not-found')) throw error
    ctx.leftover(`#${id}: not found or not a campaign app`)
    return
  }
  if (campaign.deleted === true) {
    ctx.leftover(`#${id}: already deleted on-chain; its registration deposit is stranded (unregister needs the app state)`)
    return
  }

  const pledges = await fetchPledges(appId, ctx.vaultAddress)
  const spent = new Set((await fetchSpends(appId, ctx.vaultId)).map((spend) => spend.position))
  const leaves: LiveLeaf[] = pledges
    .map((pledge, index) => ({ ...pledge, position: index }))
    .filter((pledge) => !spent.has(pledge.position))
  const known = leaves.filter((leaf) => ctx.sessions.has(leaf.backer))
  const unknown = leaves.filter((leaf) => !ctx.sessions.has(leaf.backer))
  for (const leaf of unknown) {
    ctx.leftover(`#${id}: live pledge ${formatAlgo(leaf.amount)} ALGO by ${leaf.backer} (no keys - refund via UI)`)
  }

  await settleCampaign(campaign, appId, known, ctx)
}

type RunAction = (label: string, action: () => Promise<unknown>) => Promise<boolean>

async function cancelOpenLeaves(known: LiveLeaf[], appId: bigint, ctx: ReclaimContext, run: RunAction): Promise<void> {
  for (const leaf of known) {
    const session = ctx.sessions.get(leaf.backer)
    if (session !== undefined) {
      await run(`cancelled ${formatAlgo(leaf.amount)} ALGO pledge`, () => cancelPledge(appId, session, leaf))
    }
  }
}

async function refundLeaves(known: LiveLeaf[], appId: bigint, ctx: ReclaimContext, run: RunAction): Promise<void> {
  for (const leaf of known) {
    const session = ctx.sessions.get(leaf.backer)
    if (session !== undefined) {
      await run(`refunded ${formatAlgo(leaf.amount)} ALGO pledge`, () => refund(appId, session, leaf))
    }
  }
}

async function settleCampaign(campaign: CampaignViewModel, appId: bigint, known: LiveLeaf[], ctx: ReclaimContext): Promise<void> {
  const id = appId.toString()
  const creatorSession = ctx.sessions.get(campaign.creator)
  const run: RunAction = async (label, action) => {
    try {
      await action()
      ctx.report(`#${id}: ${label}`)
      return true
    } catch (error) {
      ctx.leftover(`#${id}: ${label} failed (${error instanceof Error ? error.message : String(error)})`)
      return false
    }
  }

  if (campaign.status === 'open' && ctx.now < campaign.deadlineSeconds) {
    await cancelOpenLeaves(known, appId, ctx, run)
  } else if (campaign.status === 'successful' || (campaign.status === 'open' && campaign.raisedMicroAlgos >= campaign.goalMicroAlgos)) {
    if (creatorSession === undefined) {
      ctx.leftover(`#${id}: funded but creator ${campaign.creator} has no keys`)
    } else {
      await run('claimed to creator', () => claim(appId, creatorSession))
    }
  } else {
    await refundLeaves(known, appId, ctx, run)
  }

  if (creatorSession === undefined) {
    ctx.leftover(`#${id}: creator ${campaign.creator} has no keys (cannot delete/unregister)`)
  } else {
    await run('deleted and unregistered', () => deleteCampaign(appId, creatorSession))
  }
}

void (async () => {
  const sessions = knownSessions()
  if (sessions.size === 0) {
    throw new Error('No *_MNEMONIC env vars found (source ../contracts/.env.testnet first).')
  }
  const vaultId = appIdFromEnv('VITE_VAULT_APP_ID')
  let leftovers = 0
  const ctx: ReclaimContext = {
    sessions,
    vaultId,
    vaultAddress: getApplicationAddress(vaultId).toString(),
    now: await fetchChainTimestamp(),
    report: (message) => {
      console.log(message)
    },
    leftover: (message) => {
      leftovers += 1
      console.log(`LEFTOVER: ${message}`)
    },
  }

  for (const appId of targetAppIds()) {
    await reclaimApp(appId, ctx)
  }

  if (leftovers > 0) {
    console.log(`${leftovers.toString()} leftover item(s) need manual action (see above).`)
    process.exit(1)
  }
  console.log('reclaimed: nothing left')
})()
