import { isRecord } from '../../utils/isRecord'
import type { SignTxn } from './auth'
import { ensureSession, requireSession } from './auth'
import { HTTP_OK, readJson, statusFailure, withFailureLog } from './client'

/**
 * Optional backend pinning: cover images and campaign metadata blobs, authenticated with the cached session.
 */

function pinnedCid(json: unknown): string {
  if (!isRecord(json) || typeof json.cid !== 'string' || json.cid === '') {
    throw new Error('Pinning failed. Try again.')
  }
  return json.cid
}

/** Inputs for a cover-image upload (see `uploadCover`). */
export interface CoverUpload {
  baseUrl: string
  address: string
  chainId: string | undefined
  sign: (payload: string) => Promise<{ signature: Uint8Array; authenticatorData: Uint8Array }>
  /** Transaction signer for wallets without message signing (universal sign-in fallback). */
  signTxn?: SignTxn | undefined
  /** Called before the transaction-based sign-in fallback. */
  onFallback?: ((message: string) => void) | undefined
  file: File
}

/**
 * Pin a cover image through the backend, reusing the cached session (one wallet popup per session).
 *
 * @param upload Upload inputs.
 * @param upload.baseUrl Backend base URL.
 * @param upload.address Signer address for the challenge.
 * @param upload.chainId CAIP-2 chain id for the SIWA request, if the network config provides one.
 * @param upload.sign Wallet message signer (receives the base64 SIWA payload), returning raw signature bytes.
 * @param upload.signTxn Transaction signer for wallets without message signing (universal sign-in fallback).
 * @param upload.onFallback Called before the transaction-based sign-in fallback.
 * @param upload.file Image file to pin.
 * @returns The `ipfs://` URI to store as the campaign metadata URI.
 */
export function uploadCover(upload: CoverUpload): Promise<string> {
  return withFailureLog('upload-cover', () => requestCoverUpload(upload))
}

async function requestCoverUpload({ baseUrl, address, chainId, sign, signTxn, onFallback, file }: CoverUpload): Promise<string> {
  if (baseUrl === '') throw new Error('Image upload needs the backend configured (VITE_BACKEND_URL).')

  const token = await ensureSession({
    baseUrl,
    address,
    chainId,
    sign,
    signTxn,
    onFallback,
    statement: 'Sign in to kasakame to upload a cover image.',
    action: 'upload',
  })

  let upload: Response
  try {
    upload = await fetch(`${baseUrl}/uploads?filename=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': file.type },
      body: file,
    })
  } catch (error) {
    throw new Error('Pinning failed. Is the backend reachable?', { cause: error })
  }
  requireSession(upload, address)
  if (upload.status !== HTTP_OK) {
    throw new Error('Pinning failed. Try again.', { cause: statusFailure(upload.status) })
  }
  return `ipfs://${pinnedCid(await readJson(upload, 'upload-cover'))}`
}

/** Inputs for a metadata-blob upload (see `uploadMetadata`). */
export interface MetadataUpload {
  baseUrl: string
  address: string
  chainId: string | undefined
  sign: (payload: string) => Promise<{ signature: Uint8Array; authenticatorData: Uint8Array }>
  /** Transaction signer for wallets without message signing (universal sign-in fallback). */
  signTxn?: SignTxn | undefined
  /** Called before the transaction-based sign-in fallback. */
  onFallback?: ((message: string) => void) | undefined
  name: string
  description: string
  image: string
  category: string
}

/**
 * Pin a campaign metadata blob through the backend using the cached session; blank optional fields are omitted.
 *
 * @param upload Upload inputs.
 * @param upload.baseUrl Backend base URL.
 * @param upload.address Signer address for the challenge.
 * @param upload.chainId CAIP-2 chain id for the SIWA request, if the network config provides one.
 * @param upload.sign Wallet message signer (receives the base64 SIWA payload), returning raw signature bytes.
 * @param upload.signTxn Transaction signer for wallets without message signing (universal sign-in fallback).
 * @param upload.onFallback Called before the transaction-based sign-in fallback.
 * @param upload.name Campaign title.
 * @param upload.description Campaign description, omitted when blank.
 * @param upload.image Cover image URI.
 * @param upload.category Campaign category, omitted when blank.
 * @returns The `ipfs://` URI to store as the campaign metadata URI.
 */
export function uploadMetadata(upload: MetadataUpload): Promise<string> {
  return withFailureLog('upload-metadata', () => requestMetadataUpload(upload))
}

async function requestMetadataUpload({
  baseUrl,
  address,
  chainId,
  sign,
  signTxn,
  onFallback,
  name,
  description,
  image,
  category,
}: MetadataUpload): Promise<string> {
  if (baseUrl === '') throw new Error('Metadata upload needs the backend configured (VITE_BACKEND_URL).')

  const token = await ensureSession({
    baseUrl,
    address,
    chainId,
    sign,
    signTxn,
    onFallback,
    statement: 'Sign in to kasakame to upload campaign metadata.',
    action: 'metadata upload',
  })

  const metadata: Record<string, string> = { name, image }
  if (description !== '') metadata.description = description
  if (category !== '') metadata.category = category
  let upload: Response
  try {
    upload = await fetch(`${baseUrl}/uploads/metadata`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(metadata),
    })
  } catch (error) {
    throw new Error('Metadata pinning failed. Is the backend reachable?', { cause: error })
  }
  requireSession(upload, address)
  if (upload.status !== HTTP_OK) {
    throw new Error('Metadata pinning failed. Try again.', { cause: statusFailure(upload.status) })
  }
  return `ipfs://${pinnedCid(await readJson(upload, 'upload-metadata'))}`
}
