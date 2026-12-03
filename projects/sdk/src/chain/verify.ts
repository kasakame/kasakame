import { sha256 } from '@noble/hashes/sha2.js'
import { base64ToBytes, bytesToHex } from 'algosdk'
import { getSdkConfig } from '../runtime/config.js'
import { sdkLogger } from '../runtime/log.js'
import { SPECS_VERSION } from '../runtime/specs-version.js'
import { u64be } from './bytes.js'
import { APP_SPEC, RegistryClient } from './clients.js'
import { classifyChainError, SdkError } from './errors.js'
import { readWithClassification } from './reads.js'

// Byte width of the program-length prefix.
const UINT64_BYTES = 8

/**
 * Hash the Campaign bytecode embedded in the generated spec: `sha256(itob(approval.length) ‖ approval ‖ clear)`.
 *
 * @returns The 32-byte program hash the Registry verifies at `register`.
 */
function campaignProgramHash(): Uint8Array {
  const { byteCode } = APP_SPEC
  if (byteCode === undefined) {
    throw new SdkError('validation', 'Campaign spec has no byteCode; run codegen first', { operation: 'verifyDeployment' })
  }
  const approval = base64ToBytes(byteCode.approval)
  const clear = base64ToBytes(byteCode.clear)
  const preimage = new Uint8Array(UINT64_BYTES + approval.length + clear.length)
  preimage.set(u64be(BigInt(approval.length)), 0)
  preimage.set(approval, UINT64_BYTES)
  preimage.set(clear, UINT64_BYTES + approval.length)
  return sha256(preimage)
}

/**
 * Verify that the configured Registry expects this SDK's Campaign program hash; a mismatch would create a campaign that `register` rejects. No-op when no Registry is configured.
 *
 * @returns A promise that resolves when the Registry expects this bundle.
 * @throws {SdkError} When the Registry expects another bundle, or its hash cannot be read.
 */
export function verifyDeployment(): Promise<void> {
  const { algorand, registryAppId } = getSdkConfig()
  if (registryAppId === 0n) {
    sdkLogger().debug('deployment.skipped', { reason: 'no-registry' })
    return Promise.resolve()
  }
  return readWithClassification({ operation: 'verifyDeployment', appId: registryAppId }, async () => {
    let registryHash: Uint8Array | undefined
    try {
      const registry = new RegistryClient({ algorand, appId: registryAppId })
      registryHash = (await registry.state.global.campaignProgramHash()).asByteArray()
    } catch (error) {
      const classified = classifyChainError(error, { operation: 'verifyDeployment', appId: registryAppId })
      const message = `could not read the Registry campaign program hash: ${classified.message}`
      throw new SdkError(classified.type, message, {
        operation: 'verifyDeployment',
        appId: registryAppId,
        ...(classified.code === undefined ? {} : { code: classified.code }),
        cause: error,
        details: error,
      })
    }
    const expectedHash = campaignProgramHash()
    if (registryHash === undefined || bytesToHex(registryHash) !== bytesToHex(expectedHash)) {
      const registryHex = registryHash === undefined ? 'missing' : bytesToHex(registryHash)
      throw new SdkError(
        'registry-mismatch',
        `the Registry expects Campaign program hash ${registryHex}, but this SDK ships contracts ${SPECS_VERSION} (${bytesToHex(expectedHash)})`,
        { operation: 'verifyDeployment', appId: registryAppId },
      )
    }
    sdkLogger().debug('deployment.verified', {
      registryAppId: registryAppId.toString(),
      specsVersion: SPECS_VERSION,
      programHash: bytesToHex(expectedHash),
    })
  })
}
