import type * as Sdk from './index.js'

/** Role of a public function export. */
export type PublicApiRole = 'operation' | 'span' | 'helper' | 'config' | 'build'

/** Every callable export from the package root. */
export type PublicFunctionName = {
  [K in keyof typeof Sdk]: (typeof Sdk)[K] extends (...args: never[]) => unknown ? K : never
}[keyof typeof Sdk]

/** One role per public function; an operation role also names the operation table entry. */
export const PUBLIC_API = {
  campaignFromHeader: 'helper',
  campaignStatus: 'helper',
  cancelPledge: 'operation',
  claim: 'operation',
  classifyError: 'helper',
  clearCachedCampaigns: 'helper',
  clearTreeCache: 'helper',
  configureSdk: 'config',
  createCampaign: 'operation',
  createLevelLogger: 'config',
  deleteCampaign: 'operation',
  fetchCampaign: 'operation',
  fetchCampaignHeader: 'operation',
  fetchCampaignIds: 'operation',
  fetchChainTimestamp: 'operation',
  fetchMyLeaves: 'operation',
  fetchMyPledgeTotal: 'operation',
  fetchPledges: 'operation',
  fetchRegisteredCampaignIds: 'operation',
  fetchSpends: 'operation',
  fetchVaultBox: 'operation',
  fetchVaultConfig: 'operation',
  finalize: 'operation',
  getCachedCampaigns: 'helper',
  isRegistered: 'operation',
  listCampaigns: 'operation',
  loadTree: 'operation',
  pledge: 'operation',
  refund: 'operation',
  refundOpUpIterations: 'helper',
  refundWindowEndsAt: 'helper',
  registerCampaign: 'operation',
  releaseClaimed: 'operation',
  setCachedCampaigns: 'helper',
  settleOpen: 'operation',
  verifyDeployment: 'operation',
  waitForIndexerCatchUp: 'span',
  waitForIndexerRound: 'span',
} as const satisfies Record<PublicFunctionName, PublicApiRole>
