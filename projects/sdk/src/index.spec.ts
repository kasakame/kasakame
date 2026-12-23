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
  'LOOKUP_CODES',
  'MAX_TREE_SIZE',
  'NETWORK_CODES',
  'REGISTRATION_SKIP_REASONS',
  'REGISTRY_CODES',
  'SELECTOR_ABORT',
  'SELECTOR_CAMPAIGN_CLAIM',
  'SELECTOR_CANCEL',
  'SELECTOR_CREATE',
  'SELECTOR_DELETE',
  'SELECTOR_PLEDGE',
  'SELECTOR_REFUND',
  'SELECTOR_REGISTER',
  'SELECTOR_VAULT_REFUND',
  'SESSION_CODES',
  'SPECS_VERSION',
  'STATE_CODES',
  'SdkError',
  'VALIDATION_CODES',
  'VAULT_BOX_STATUS',
  'WALLET_CODES',
  'abortCampaign',
  'campaignFromHeader',
  'campaignProgramHash',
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
  'fetchMyPledges',
  'fetchPledges',
  'fetchRegisteredCampaignIds',
  'fetchSpends',
  'fetchVaultBox',
  'fetchVaultBoxOrUndefined',
  'fetchVaultConfig',
  'finalize',
  'getCachedCampaigns',
  'isCreatorOnlyErrorCode',
  'isRegistered',
  'listCampaigns',
  'loadTree',
  'pledge',
  'pledgeGroup',
  'refund',
  'refundGroup',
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
