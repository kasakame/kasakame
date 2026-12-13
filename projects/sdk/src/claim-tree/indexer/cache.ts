import type algosdk from 'algosdk'
import { EVENTS } from '../../events.js'
import { logEvent } from '../../runtime/log.js'
import { registerSessionReset } from '../../runtime/session-cache.js'
import type { PledgeEvent } from './events.js'

// Session memo for campaign app calls, parsed pledges, and blocks, cleared wholesale by `clearTreeCache` around proof-carrying submissions; bounded vault fallbacks are not memoized.
export const appCallCache = new Map<bigint, Promise<algosdk.indexerModels.Transaction[]>>()
export const pledgeCache = new Map<string, Promise<PledgeEvent[]>>()
export const blockCache = new Map<bigint, Promise<{ transactions?: algosdk.indexerModels.Transaction[] }>>()
// Keep concurrent block reads small enough that a large replay does not trip the indexer rate limit.
export const BLOCK_LOOKUP_CHUNK = 16
// Per-map count bound for memoized campaign histories, parsed pledges, and blocks.
export const TREE_CACHE_MAX_ENTRIES = 32

/** Which memo an entry belongs to. */
export type CacheKind = 'calls' | 'block' | 'pledges'

/** Per-replay counters for the `tree.load` and `indexer.replay` events. */
export interface ReplayStats {
  /** Cache reads that reused a memoized value. */
  cacheHits: number
  /** Indexer pages fetched. */
  pages: number
  /** Block lookups performed. */
  blocks: number
}

/**
 * Fresh replay counters.
 *
 * @returns Zeroed counters.
 */
export function emptyReplayStats(): ReplayStats {
  return { cacheHits: 0, pages: 0, blocks: 0 }
}

/**
 * Drop memoized indexer reads; the SDK's write helpers call it around proof-carrying submissions, plain reads reuse the cache.
 */
export function clearTreeCache(): void {
  for (const key of appCallCache.keys()) {
    logEvent(EVENTS.treeCacheEvict, { kind: 'calls', key: key.toString(), reason: 'cleared' })
  }
  for (const key of pledgeCache.keys()) {
    logEvent(EVENTS.treeCacheEvict, { kind: 'pledges', key, reason: 'cleared' })
  }
  for (const key of blockCache.keys()) {
    logEvent(EVENTS.treeCacheEvict, { kind: 'block', key: key.toString(), reason: 'cleared' })
  }
  appCallCache.clear()
  pledgeCache.clear()
  blockCache.clear()
}

/**
 * Memoized fetch so duplicate and repeat reads reuse one download; only resolved values stick, so a transient failure retries naturally.
 *
 * @param cache Memo map keyed by id.
 * @param key Cache key.
 * @param load The fetch to memoize.
 * @param kind Which memo the entry belongs to, for diagnostics.
 * @param stats Optional replay counters to update.
 * @returns The cached or freshly loaded value.
 */
export function loadOnce<K extends bigint | string, T>(
  cache: Map<K, Promise<T>>,
  key: K,
  load: () => Promise<T>,
  kind: CacheKind,
  stats?: ReplayStats,
): Promise<T> {
  // Register on use, not at module load, so `sideEffects: false` cannot drop the reset.
  registerSessionReset(clearTreeCache)
  const hit = cache.get(key)
  if (hit !== undefined) {
    // Promote the hit so recently read campaigns survive eviction.
    cache.delete(key)
    cache.set(key, hit)
    if (stats !== undefined) stats.cacheHits += 1
    logEvent(EVENTS.treeCacheHit, { kind, key: key.toString() })
    return hit
  }
  const pending = load()
  cache.set(key, pending)
  if (cache.size > TREE_CACHE_MAX_ENTRIES) {
    // The map grew past the bound, so its first key is the least recently used.
    const oldest = cache.keys().next()
    /* v8 ignore next - the size check guarantees a key */
    if (oldest.done === true) throw new Error('cache is empty')
    cache.delete(oldest.value)
    logEvent(EVENTS.treeCacheEvict, { kind, key: oldest.value.toString(), reason: 'evicted' })
  }
  void pending.catch(() => {
    // A newer load may have replaced this entry; only the promise that still owns the key may evict it.
    if (cache.get(key) !== pending) return
    cache.delete(key)
    logEvent(EVENTS.treeCacheEvict, { kind, key: key.toString(), reason: 'load-failed' })
  })
  return pending
}
