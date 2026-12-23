import { CAMPAIGN_STATUS_CLAIMED, CAMPAIGN_STATUS_FAILED, CAMPAIGN_STATUS_OPEN } from '@kasakame/constants'
import type algosdk from 'algosdk'
import { bytesToHex, encodeAddress } from 'algosdk'
import { u64beDecode } from '../chain/bytes.js'
import { EVENTS } from '../events.js'
import { logEvent } from '../runtime/log.js'

// Box name and ARC-4 prefix sizes.
const BOX_NAME_BYTES = 9
const BITS_PER_BYTE = 8
const UINT16_BYTES = 2
// Creator address keys and the claim-tree root are both 32 bytes.
const FIXED_BYTES = 32
const UINT64_BYTES = 8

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
  return u64beDecode(name.subarray(1))
}

/** The global-state key names this contract materialises. */
const KNOWN_KEYS = ['creator', 'title', 'metadataUri', 'goal', 'deadline', 'startsAt', 'hardCap', 'raised', 'status', 'root', 'n'] as const

const utf8 = new TextDecoder()

function decodeKey(keyBytes: Uint8Array): string {
  return utf8.decode(keyBytes)
}

// Indexer and algod TealValue types: 1 = bytes, 2 = uint.
const TEAL_BYTES = 1
const TEAL_UINT = 2

/** Global-state value shape shared by algod and indexer responses. */
interface GlobalStateValue {
  type: number
  bytes: Uint8Array
  uint: bigint
}

/** Global-state entry shape shared by algod and indexer responses. */
interface GlobalStateEntry {
  key: Uint8Array
  value: GlobalStateValue
}

/** Application fields shared by algod and indexer responses. */
export interface CampaignApplication {
  id: bigint
  deleted?: boolean
  createdAtRound?: bigint
  deletedAtRound?: bigint
  params?: {
    /** Indexer returns a string; algod returns an Address. */
    creator?: string | algosdk.Address
    globalState?: readonly GlobalStateEntry[]
  }
}

/**
 * A teal value's bytes only when it really holds bytes; uint entries can carry an empty bytes array.
 *
 * @param value Teal value.
 * @returns The bytes payload, or undefined for a uint or malformed entry.
 */
function bytesValue(value: GlobalStateValue): Uint8Array | undefined {
  return value.type === TEAL_BYTES && value.bytes instanceof Uint8Array ? value.bytes : undefined
}

/**
 * A teal value's uint only when it really holds a uint.
 *
 * @param value Teal value.
 * @returns The uint payload, or undefined for a bytes or malformed entry.
 */
function uintValue(value: GlobalStateValue): bigint | undefined {
  return value.type === TEAL_UINT && typeof value.uint === 'bigint' ? value.uint : undefined
}

function isKnownKey(key: string): key is (typeof KNOWN_KEYS)[number] {
  return (KNOWN_KEYS as readonly string[]).includes(key)
}

/** Campaign global state recovered from chain values; malformed keys stay absent. */
export interface DecodedGlobalState {
  creator?: string
  title?: string
  metadataUri?: string
  goal?: bigint
  deadline?: bigint
  startsAt?: bigint
  hardCap?: bigint
  raised?: bigint
  status?: bigint
  root?: Uint8Array
  n?: bigint
}

/**
 * Apply one known global-state key, skipping a value whose type or length does not match the contract.
 *
 * @param state Accumulated state.
 * @param key Known global-state key.
 * @param value Teal value.
 */
function applyStateValue(state: DecodedGlobalState, key: (typeof KNOWN_KEYS)[number], value: GlobalStateValue): void {
  if (key === 'creator') {
    const bytes = bytesValue(value)
    // encodeAddress throws unless the key is a 32-byte address.
    if (bytes?.length === FIXED_BYTES) state.creator = encodeAddress(bytes)
    return
  }
  if (key === 'title' || key === 'metadataUri') {
    const bytes = bytesValue(value)
    if (bytes !== undefined) state[key] = utf8.decode(bytes)
    return
  }
  if (key === 'root') {
    const bytes = bytesValue(value)
    if (bytes?.length === FIXED_BYTES) state.root = bytes
    return
  }
  const uint = uintValue(value)
  if (uint !== undefined) state[key] = uint
}

/**
 * Extract the contract's global state from an algod or indexer application; unknown keys are ignored so other apps are safely filtered out.
 *
 * @param app Application with the campaign's global state.
 * @returns Decoded global-state values.
 */
export function decodeGlobalState(app: CampaignApplication): DecodedGlobalState {
  const state: DecodedGlobalState = {}
  for (const kv of app.params?.globalState ?? []) {
    const key = decodeKey(kv.key)
    if (isKnownKey(key)) applyStateValue(state, key, kv.value)
  }
  return state
}

/** A live campaign's decoded global state. */
export interface CampaignState {
  creator: string
  title: string
  metadataUri: string
  goal: bigint
  deadline: bigint
  startsAt: bigint
  hardCap: bigint
  raised: bigint
  status: bigint
  root: Uint8Array
  n: bigint
}

/**
 * Decode a campaign's global state when the application exposes every campaign key.
 *
 * @param app Application to decode.
 * @returns The decoded state, or undefined when the app is not a campaign.
 */
export function campaignState(app: CampaignApplication): CampaignState | undefined {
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
    startsAt: state.startsAt ?? 0n,
    hardCap: state.hardCap ?? 0n,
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
 * Decode one ARC-4 byte[] argument (2-byte length prefix plus payload).
 *
 * @param arg Encoded argument.
 * @returns The decoded string, or undefined when the length prefix or payload is malformed.
 */
function decodeAbiBytes(arg: Uint8Array | undefined): string | undefined {
  if (arg === undefined || arg.length < UINT16_BYTES) return undefined
  const length = readU16BE(arg, 0)
  if (UINT16_BYTES + length !== arg.length) return undefined
  return utf8.decode(arg.subarray(UINT16_BYTES, UINT16_BYTES + length))
}

/**
 * Decode one ARC-4 uint64 argument.
 *
 * @param arg Encoded argument.
 * @returns The decoded value, or undefined when it is not exactly 8 bytes.
 */
function decodeAbiUint64(arg: Uint8Array | undefined): bigint | undefined {
  if (arg?.length !== UINT64_BYTES) return undefined
  return u64beDecode(arg)
}

/**
 * Normalize an on-chain `startsAt` timestamp into an optional read-model field, omitting `0n` (immediate launch).
 *
 * @param startsAt Raw on-chain start timestamp, or undefined.
 * @returns An object carrying `startsAtSeconds` only when scheduled in the future.
 */
export function optionalStartsAt(startsAt: bigint | undefined): { startsAtSeconds?: bigint } {
  return startsAt === undefined || startsAt === 0n ? {} : { startsAtSeconds: startsAt }
}

/**
 * Normalize an on-chain `hardCap` into an optional read-model field, omitting `0n` (uncapped).
 *
 * @param hardCap Raw on-chain funding cap, or undefined.
 * @returns An object carrying `hardCapMicroAlgos` only when capped.
 */
export function optionalHardCap(hardCap: bigint | undefined): { hardCapMicroAlgos?: bigint } {
  return hardCap === undefined || hardCap === 0n ? {} : { hardCapMicroAlgos: hardCap }
}

/**
 * Decode Campaign.create ARC-56 args (selector stripped): vault, title, metadataUri, goal, deadline, startsAt, hardCap (uint64 = 8 BE bytes; byte[] = 2-byte length prefix).
 *
 * @param args Application call args with the 4-byte method selector already removed.
 * @returns The decoded title, metadata URI, goal, deadline, startsAt, and hardCap, or empty values when an argument is malformed.
 */
export function decodeCreateArgs(args: Uint8Array[]): {
  title: string
  metadataUri: string
  goal: bigint
  deadline: bigint
  startsAt: bigint
  hardCap: bigint
} {
  // args[0] = vault (uint64); not needed in the header.
  const [, titleArg, metadataUriArg, goalArg, deadlineArg, startsAtArg, hardCapArg] = args
  const title = decodeAbiBytes(titleArg)
  const metadataUri = decodeAbiBytes(metadataUriArg)
  const goal = decodeAbiUint64(goalArg)
  const deadline = decodeAbiUint64(deadlineArg)
  const startsAt = startsAtArg === undefined ? 0n : decodeAbiUint64(startsAtArg)
  const hardCap = hardCapArg === undefined ? 0n : decodeAbiUint64(hardCapArg)
  if (
    title === undefined ||
    metadataUri === undefined ||
    goal === undefined ||
    deadline === undefined ||
    startsAt === undefined ||
    hardCap === undefined
  ) {
    return { title: '', metadataUri: '', goal: 0n, deadline: 0n, startsAt: 0n, hardCap: 0n }
  }
  return { title, metadataUri, goal, deadline, startsAt, hardCap }
}
