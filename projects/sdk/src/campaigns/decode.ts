import { CAMPAIGN_STATUS_CLAIMED, CAMPAIGN_STATUS_FAILED, CAMPAIGN_STATUS_OPEN } from '@kasakame/constants'
import type algosdk from 'algosdk'
import { bytesToHex, encodeAddress } from 'algosdk'
import { u64beDecode } from '../chain/bytes.js'
import { EVENTS } from '../events.js'
import { logEvent } from '../runtime/log.js'

// Box name and ARC-4 prefix sizes.
const BOX_NAME_BYTES = 9
const APP_ID_BYTES = 8
const BITS_PER_BYTE = 8
const BITS_PER_BYTE_BIG = 8n
const UINT16_BYTES = 2

/**
 * Decode a box name carrying an 8-byte big-endian app id after a single-byte prefix.
 *
 * @param name Box name bytes.
 * @param prefix Expected first byte ('r' for registry, 'c' for vault).
 * @returns The campaign app id, or undefined when the name doesn't match.
 */
export function decodeBoxAppId(name: Uint8Array, prefix: number): bigint | undefined {
  if (name.length !== BOX_NAME_BYTES || name[0] !== prefix) {
    logEvent(EVENTS.campaignDecodeInvalidBox, { nameHex: bytesToHex(name), prefix })
    return undefined
  }
  let id = 0n
  for (let i = 1; i <= APP_ID_BYTES; i++) {
    /* v8 ignore next */
    id = (id << BITS_PER_BYTE_BIG) | BigInt(name[i] ?? 0)
  }
  return id
}

/** The global-state key names this contract materialises. */
const KNOWN_KEYS = ['creator', 'title', 'metadataUri', 'goal', 'deadline', 'raised', 'status', 'root', 'n'] as const

const utf8 = new TextDecoder()

function decodeKey(keyBytes: Uint8Array): string {
  return utf8.decode(keyBytes)
}

/**
 * Extract the contract's global state from an indexer `Application`; unknown keys are ignored so other apps are safely filtered out.
 *
 * @param app Indexer application with the campaign's global state.
 * @returns Decoded global-state values.
 */
export function decodeGlobalState(app: algosdk.indexerModels.Application): {
  creator?: string
  title?: string
  metadataUri?: string
  goal?: bigint
  deadline?: bigint
  raised?: bigint
  status?: bigint
  root?: Uint8Array
  n?: bigint
} {
  const result: {
    creator?: string
    title?: string
    metadataUri?: string
    goal?: bigint
    deadline?: bigint
    raised?: bigint
    status?: bigint
    root?: Uint8Array
    n?: bigint
  } = {}

  for (const kv of app.params.globalState ?? []) {
    const key = decodeKey(kv.key)
    if (!(KNOWN_KEYS as readonly string[]).includes(key)) continue

    if (key === 'creator') {
      result.creator = encodeAddress(kv.value.bytes)
    } else if (key === 'title') {
      result.title = utf8.decode(kv.value.bytes)
    } else if (key === 'metadataUri') {
      result.metadataUri = utf8.decode(kv.value.bytes)
    } else if (key === 'goal') {
      result.goal = kv.value.uint
    } else if (key === 'deadline') {
      result.deadline = kv.value.uint
    } else if (key === 'raised') {
      result.raised = kv.value.uint
    } else if (key === 'status') {
      result.status = kv.value.uint
    } else if (key === 'root') {
      result.root = kv.value.bytes
    } else {
      result.n = kv.value.uint
    }
  }

  return result
}

/** A live campaign's decoded global state. */
export interface CampaignState {
  creator: string
  title: string
  metadataUri: string
  goal: bigint
  deadline: bigint
  raised: bigint
  status: bigint
  root: Uint8Array
  n: bigint
}

/**
 * Decode a campaign's global state when the application exposes every campaign key.
 *
 * @param app Indexer application to decode.
 * @returns The decoded state, or undefined when the app is not a campaign.
 */
export function campaignState(app: algosdk.indexerModels.Application): CampaignState | undefined {
  const state = decodeGlobalState(app)
  if (
    state.creator === undefined ||
    state.title === undefined ||
    state.metadataUri === undefined ||
    state.goal === undefined ||
    state.deadline === undefined ||
    state.raised === undefined ||
    state.status === undefined ||
    state.root === undefined ||
    state.n === undefined
  ) {
    return undefined
  }
  return {
    creator: state.creator,
    title: state.title,
    metadataUri: state.metadataUri,
    goal: state.goal,
    deadline: state.deadline,
    raised: state.raised,
    status: state.status,
    root: state.root,
    n: state.n,
  }
}

/**
 * Map a raw campaign status to its display word.
 *
 * @param status Raw on-chain status.
 * @param appId Campaign application id, for diagnostics.
 * @returns The display status.
 */
export function campaignStatusFromRaw(status: bigint | undefined, appId: bigint): 'open' | 'failed' | 'claimed' {
  if (status === CAMPAIGN_STATUS_OPEN) return 'open'
  if (status === CAMPAIGN_STATUS_FAILED) return 'failed'
  if (status === CAMPAIGN_STATUS_CLAIMED) return 'claimed'
  logEvent(EVENTS.campaignDecodeInvalidStatus, {
    appId: appId.toString(),
    rawStatus: status === undefined ? 'missing' : status.toString(),
  })
  return 'open'
}

/**
 * Read a big-endian uint16 at offset.
 *
 * @param bytes The bytes to read from.
 * @param offset Offset of the uint16.
 * @returns The decoded value.
 */
function readU16BE(bytes: Uint8Array, offset: number): number {
  /* v8 ignore next - offset is always 0 with 2+ byte args in practice; the fallback satisfies noUncheckedIndexedAccess */
  return ((bytes[offset] ?? 0) << BITS_PER_BYTE) | (bytes[offset + 1] ?? 0)
}

/**
 * Decode the ARC-56 tuple args of Campaign.create (selector stripped): vault, title, metadataUri, goal, deadline; uint64s are 8 big-endian bytes, byte[]s carry a 2-byte length prefix.
 *
 * @param args Application call args with the 4-byte method selector already removed.
 * @returns The decoded title, metadata URI, goal and deadline.
 */
export function decodeCreateArgs(args: Uint8Array[]): {
  title: string
  metadataUri: string
  goal: bigint
  deadline: bigint
} {
  // args[0] = vault (uint64); not needed in the header.
  const [, titleArg, metadataUriArg, goalArg, deadlineArg] = args
  /* v8 ignore next - args.length >= 5 is guaranteed by the caller, so the fallback is unreachable */
  if (titleArg === undefined || metadataUriArg === undefined || goalArg === undefined || deadlineArg === undefined) {
    return { title: '', metadataUri: '', goal: 0n, deadline: 0n }
  }
  const titleLen = readU16BE(titleArg, 0)
  const uriLen = readU16BE(metadataUriArg, 0)
  return {
    title: utf8.decode(titleArg.slice(UINT16_BYTES, UINT16_BYTES + titleLen)),
    metadataUri: utf8.decode(metadataUriArg.slice(UINT16_BYTES, UINT16_BYTES + uriLen)),
    goal: u64beDecode(goalArg),
    deadline: u64beDecode(deadlineArg),
  }
}
