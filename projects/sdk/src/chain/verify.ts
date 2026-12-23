import { sha256 } from '@noble/hashes/sha2.js'
import { base64ToBytes, bytesToHex } from 'algosdk'
import { REGISTRY_CODES, VALIDATION_CODES } from '../codes.js'
import { SdkError, classifyError } from '../errors.js'
import { VERIFY_DEPLOYMENT } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import { SPECS_VERSION } from '../runtime/specs-version.js'
import { u64be } from './bytes.js'
import { APP_SPEC, RegistryClient } from './clients.js'
import { validationFailure } from './failure-log.js'
import { read, startRead } from './reads.js'

// Byte width of the program-length prefix.
const UINT64_BYTES = 8

/**
 * Compute the official Campaign program hash `sha256(itob(approval.length) ‖ approval ‖ clear)`.
 *
 * @param approval Approval program bytecode.
 * @param clear Clear-state program bytecode.
 * @returns The 32-byte program hash the Registry verifies at `register`.
 */
export function campaignProgramHash(approval: Uint8Array, clear: Uint8Array): Uint8Array {
  const preimage = new Uint8Array(UINT64_BYTES + approval.length + clear.length)
  preimage.set(u64be(BigInt(approval.length)), 0)
  preimage.set(approval, UINT64_BYTES)
  preimage.set(clear, UINT64_BYTES + approval.length)
  return sha256(preimage)
}

/**
 * Hash the Campaign bytecode embedded in the generated spec: `sha256(itob(approval.length) ‖ approval ‖ clear)`.
 *
 * @param registryAppId The configured Registry app id, attached if the bytecode is missing.
 * @returns The 32-byte program hash the Registry verifies at `register`.
 */
function embeddedCampaignProgramHash(registryAppId: bigint): Uint8Array {
  const { byteCode } = APP_SPEC
  if (byteCode === undefined) {
    throw validationFailure(VALIDATION_CODES.missingBytecode, 'Campaign spec has no byteCode; run codegen first', VERIFY_DEPLOYMENT, {
      appId: registryAppId,
    })
  }
  return campaignProgramHash(base64ToBytes(byteCode.approval), base64ToBytes(byteCode.clear))
}

/**
 * Verify that the configured Registry expects this SDK's Campaign program hash and vault; a mismatch would create a campaign that `register` rejects. No-op when no Registry is configured.
 *
 * @returns A promise that resolves when the Registry expects this bundle and vault.
 * @throws {SdkError} When the Registry expects another bundle or vault, or its globals cannot be read.
 */
export function verifyDeployment(): Promise<void> {
  const readLog = startRead(VERIFY_DEPLOYMENT)
  return read({ operation: VERIFY_DEPLOYMENT, source: 'algod' }, async () => {
    const { algorand, registryAppId, vaultAppId } = getSdkConfig()
    if (registryAppId === 0n) {
      readLog.skip('no-registry')
      return
    }
    if (vaultAppId === 0n) {
      throw SdkError.fromCode(REGISTRY_CODES.vaultMismatch, 'this SDK is configured without a vault', {
        operation: VERIFY_DEPLOYMENT.name,
        appId: registryAppId,
      })
    }
    let registryHash: Uint8Array | undefined
    let registryVault: bigint | undefined
    try {
      const registry = new RegistryClient({ algorand, appId: registryAppId })
      const state = await registry.state.global.getAll()
      registryHash = state.campaignProgramHash?.asByteArray()
      registryVault = state.vault
    } catch (error) {
      const classified = classifyError(error, { operation: VERIFY_DEPLOYMENT.name, appId: registryAppId })
      const message = `could not read the Registry global state: ${classified.message}`
      const context = { operation: VERIFY_DEPLOYMENT.name, appId: registryAppId, cause: error, details: error }
      throw classified.code === undefined
        ? SdkError.fromType(classified.type, message, context)
        : SdkError.fromCode(classified.code, message, context)
    }
    // The Registry vault is 0 until bindVault; creating before that bind stays a supported recovery path.
    if (registryVault !== undefined && registryVault !== 0n && registryVault !== vaultAppId) {
      throw SdkError.fromCode(
        REGISTRY_CODES.vaultMismatch,
        `the Registry binds vault ${registryVault.toString()}, but this SDK is configured for vault ${vaultAppId.toString()}`,
        { operation: VERIFY_DEPLOYMENT.name, appId: registryAppId },
      )
    }
    const expectedHash = embeddedCampaignProgramHash(registryAppId)
    if (registryHash === undefined || bytesToHex(registryHash) !== bytesToHex(expectedHash)) {
      const registryHex = registryHash === undefined ? 'missing' : bytesToHex(registryHash)
      throw SdkError.fromCode(
        REGISTRY_CODES.hashMismatch,
        `the Registry expects Campaign program hash ${registryHex}, but this SDK ships contracts ${SPECS_VERSION} (${bytesToHex(expectedHash)})`,
        { operation: VERIFY_DEPLOYMENT.name, appId: registryAppId },
      )
    }
    readLog.success({
      registryAppId: registryAppId.toString(),
      specsVersion: SPECS_VERSION,
      programHash: bytesToHex(expectedHash),
    })
  })
}
