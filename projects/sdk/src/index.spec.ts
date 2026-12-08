import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import * as sdk from './index.js'
import { SPECS_VERSION } from './index.js'

const require = createRequire(import.meta.url)
// eslint-disable-next-line import/no-commonjs -- createRequire reads the contracts package.json in an ESM test.
const contractsPackage: unknown = require('../../contracts/package.json')

// The public runtime surface: adding, removing, or renaming an export requires an explicit update here and in docs/sdk.md.
const PUBLIC_EXPORTS = [
  'CONTRACT_CODES',
  'CONTRACT_ERRORS',
  'CONTRACT_ERROR_CODES',
  'CREATOR_ONLY_ERROR_CODES',
  'LOOKUP_CODES',
  'LOOKUP_ERROR_CODES',
  'MAX_TREE_SIZE',
  'NETWORK_CODES',
  'NETWORK_ERROR_CODES',
  'REGISTRY_CODES',
  'REGISTRY_ERROR_CODES',
  'SDK_ERROR_CODES',
  'SESSION_CODES',
  'SESSION_ERROR_CODES',
  'SPECS_VERSION',
  'STATE_CODES',
  'STATE_ERROR_CODES',
  'SdkError',
  'VALIDATION_CODES',
  'VALIDATION_ERROR_CODES',
  'WALLET_CODES',
  'WALLET_ERROR_CODES',
  'campaignFromHeader',
  'campaignStatus',
  'cancelPledge',
  'claim',
  'classifyError',
  'clearCachedCampaigns',
  'clearTreeCache',
  'configureSdk',
  'createCampaign',
  'createLevelLogger',
  'deleteCampaign',
  'fetchCampaign',
  'fetchCampaignHeader',
  'fetchCampaignIds',
  'fetchChainTimestamp',
  'fetchMyLeaves',
  'fetchMyPledgeTotal',
  'fetchPledges',
  'fetchRegisteredCampaignIds',
  'fetchSpends',
  'fetchVaultBox',
  'fetchVaultConfig',
  'finalize',
  'getCachedCampaigns',
  'isCreatorOnlyErrorCode',
  'isRegistered',
  'listCampaigns',
  'loadTree',
  'pledge',
  'refund',
  'refundOpUpIterations',
  'refundWindowEndsAt',
  'registerCampaign',
  'releaseClaimed',
  'setCachedCampaigns',
  'settleOpen',
  'verifyDeployment',
  'waitForIndexerCatchUp',
  'waitForIndexerRound',
]

describe('public exports', () => {
  it('match the documented runtime surface', () => {
    expect(Object.keys(sdk).sort()).toStrictEqual(PUBLIC_EXPORTS)
  })
})

describe('SPECS_VERSION', () => {
  it('matches the contracts package version', () => {
    expect(contractsPackage).toMatchObject({ version: SPECS_VERSION })
  })
})
