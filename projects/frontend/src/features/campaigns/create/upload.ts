import { MAX_METADATA_URI_BYTES } from '@kasakame/constants'
import { classifyError, WALLET_CODES } from '@kasakame/sdk'
import { adaptSignData, adaptSignTransaction, backendUrl, uploadCover, uploadMetadata } from '../../../lib/backend'
import type { Result } from '../../../lib/errors'
import { WALLET_DISMISSAL_COPY, WALLET_REJECTION_COPY } from '../../../lib/errors'
import { logError } from '../../../lib/log'

export interface UploadInput {
  address: string
  chainId: string | undefined
  signData: Parameters<typeof adaptSignData>[0]
  signTransactions: Parameters<typeof adaptSignTransaction>[0]
  title: string
  description: string
  category: string
  file: File
  /** Called before the transaction-based sign-in fallback. */
  onFallback?: ((message: string) => void) | undefined
}

/**
 * Pin the cover and metadata for a new campaign.
 *
 * @param input Creator, signers, metadata fields, and cover file.
 * @param input.address Creator address.
 * @param input.chainId CAIP-2 chain id for the SIWA upload session.
 * @param input.signData Wallet message signer.
 * @param input.signTransactions Wallet transaction signer for the fallback.
 * @param input.title Campaign title.
 * @param input.description Off-chain description.
 * @param input.category Optional category.
 * @param input.file Cover image.
 * @returns The metadata URI, or the upload failure.
 */
export async function uploadAttachments(input: UploadInput): Promise<Result<{ metadataUri: string }>> {
  let operation = 'create-upload-cover'
  try {
    const sign = adaptSignData(input.signData)
    const signTxn = adaptSignTransaction(input.signTransactions)
    const baseUrl = backendUrl()
    const coverUri = await uploadCover({
      baseUrl,
      address: input.address,
      chainId: input.chainId,
      sign,
      signTxn,
      onFallback: input.onFallback,
      file: input.file,
    })
    operation = 'create-upload-metadata'
    const metadataUri = await uploadMetadata({
      baseUrl,
      address: input.address,
      chainId: input.chainId,
      sign,
      signTxn,
      onFallback: input.onFallback,
      name: input.title.trim(),
      description: input.description.trim(),
      image: coverUri,
      category: input.category,
    })
    if (new TextEncoder().encode(metadataUri).length > MAX_METADATA_URI_BYTES) {
      return { message: "This campaign's details are too long to store. Try again." }
    }
    return { metadataUri }
  } catch (error) {
    logError(operation, error)
    const { type, code } = classifyError(error)
    if (type === 'wallet') {
      return { message: code === WALLET_CODES.dismissed ? WALLET_DISMISSAL_COPY : WALLET_REJECTION_COPY.signIn }
    }
    /* v8 ignore next - upload helpers throw Error; the String fallback is defensive. */
    return { message: error instanceof Error ? error.message : String(error) }
  }
}
