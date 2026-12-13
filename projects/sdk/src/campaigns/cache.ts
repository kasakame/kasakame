import { registerSessionReset } from '../runtime/session-cache.js'
import type { CampaignViewModel } from './view.js'

/** Last good base list (pledge-free view models), for instant paint across navigations. */
let cachedList: { campaigns: CampaignViewModel[]; nowSeconds: bigint } | undefined

/**
 * Read the cached base list, if a previous load stored one.
 *
 * @returns Cached campaigns and timestamp, or undefined on first load.
 */
export function getCachedCampaigns(): { campaigns: CampaignViewModel[]; nowSeconds: bigint } | undefined {
  if (cachedList === undefined) return undefined
  // Copies keep a consumer that attaches a pledge from mutating the shared cache.
  return { campaigns: cachedList.campaigns.map((campaign) => ({ ...campaign })), nowSeconds: cachedList.nowSeconds }
}

/**
 * Store a fresh viewer-free base list for instant paint on later mounts.
 *
 * @param result Fresh campaigns and timestamp.
 * @param result.campaigns Campaign view models.
 * @param result.nowSeconds Chain timestamp.
 */
export function setCachedCampaigns(result: { campaigns: CampaignViewModel[]; nowSeconds: bigint }): void {
  // Register on use, not at module load, so `sideEffects: false` cannot drop the reset.
  registerSessionReset(clearCachedCampaigns)
  // The cache is shared across viewers; a wallet-specific pledge would leak into another session's first paint.
  const campaigns = result.campaigns.map((campaign) => {
    const base = { ...campaign }
    delete base.myPledgeMicroAlgos
    return base
  })
  cachedList = { campaigns, nowSeconds: result.nowSeconds }
}

/**
 * Drop the cached base list (tests and explicit refreshes).
 */
export function clearCachedCampaigns(): void {
  cachedList = undefined
}
