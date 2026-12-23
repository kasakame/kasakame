import type * as Sdk from '../src/index.js'
import { OPERATION_ROLES } from './declarations.js'

/** Role of a public function export. */
export type PublicApiRole = 'operation' | 'span' | 'helper' | 'config' | 'build'

/** Every callable export from the package root. */
export type PublicFunctionName = {
  [K in keyof typeof Sdk]: (typeof Sdk)[K] extends (...args: never[]) => unknown ? K : never
}[keyof typeof Sdk]

/** One role per public function; an operation role also names the operation table entry. */
export const PUBLIC_API = {
  ...OPERATION_ROLES,
  campaignFromHeader: 'helper',
  campaignProgramHash: 'helper',
  campaignStatus: 'helper',
  classifyError: 'helper',
  clearCachedCampaigns: 'helper',
  clearTreeCache: 'helper',
  configureSdk: 'config',
  createLevelLogger: 'config',
  fetchVaultBoxOrUndefined: 'helper',
  getCachedCampaigns: 'helper',
  isCreatorOnlyErrorCode: 'helper',
  pledgeGroup: 'build',
  refundGroup: 'build',
  refundOpUpIterations: 'helper',
  refundWindowEndsAt: 'helper',
  setCachedCampaigns: 'helper',
  waitForIndexerCatchUp: 'span',
  waitForIndexerRound: 'span',
} as const satisfies Record<PublicFunctionName, PublicApiRole>
