import { isRecord } from '../../utils/isRecord'
import type { SignTxn } from './auth'
import { ensureSession, requireSession } from './auth'
import { backendFetch, HTTP_OK, readJson, statusFailure, withFailureLog } from './client'

/**
 * Optional backend pinning: cover and avatar images and campaign metadata blobs, authenticated with the cached session.
 */

function pinnedCid(json: unknown): string {
  if (!isRecord(json) || typeof json.cid !== 'string' || json.cid === '') {
    throw new Error('Pinning failed. Try again.')
  }
  return json.cid
}

/** Backend upload body cap in bytes, matching `POST /uploads`. */
export const MAX_IMAGE_BYTES = 5_242_880

/** Image MIME types accepted by `POST /uploads`. */
export const IMAGE_MIME_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

type ImageKind = 'cover' | 'avatar'

/** Inputs for an image upload (see `uploadCover` and `uploadAvatar`). */
export interface ImageUpload {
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

interface ImageUploadTarget {
  statement: string
  action: string
  operation: string
}

const IMAGE_UPLOAD_TARGETS: Record<ImageKind, ImageUploadTarget> = {
  cover: {
    statement: 'Sign in to kasakame to upload a cover image.',
    action: 'upload',
    operation: 'upload-cover',
  },
  avatar: {
    statement: 'Sign in to kasakame to upload an avatar image.',
    action: 'avatar upload',
    operation: 'upload-avatar',
  },
}

async function requestImageUpload(
  { baseUrl, address, chainId, sign, signTxn, onFallback, file }: ImageUpload,
  kind: ImageKind,
): Promise<string> {
  const target = IMAGE_UPLOAD_TARGETS[kind]
  if (baseUrl === '') throw new Error('Image upload needs the backend configured (VITE_BACKEND_URL).')

  await ensureSession({
    baseUrl,
    address,
    chainId,
    sign,
    signTxn,
    onFallback,
    statement: target.statement,
    action: target.action,
  })

  let upload: Response
  try {
    upload =
      kind === 'avatar'
        ? await backendFetch(`${baseUrl}/uploads?kind=avatar&filename=${encodeURIComponent(file.name)}`, {
            method: 'POST',
            headers: { 'content-type': file.type },
            body: file,
          })
        : await backendFetch(`${baseUrl}/uploads?filename=${encodeURIComponent(file.name)}`, {
            method: 'POST',
            headers: { 'content-type': file.type },
            body: file,
          })
  } catch (error) {
    throw new Error('Pinning failed. Is the backend reachable?', { cause: error })
  }
  requireSession(upload, address)
  if (upload.status !== HTTP_OK) {
    throw new Error('Pinning failed. Try again.', { cause: statusFailure(upload.status) })
  }
  return pinnedCid(await readJson(upload, target.operation))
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
export function uploadCover(upload: ImageUpload): Promise<string> {
  return withFailureLog('upload-cover', async () => `ipfs://${await requestImageUpload(upload, 'cover')}`)
}

/**
 * Pin a square avatar image through the backend, reusing the cached session.
 *
 * @param upload Upload inputs.
 * @param upload.baseUrl Backend base URL.
 * @param upload.address Signer address for the challenge.
 * @param upload.chainId CAIP-2 chain id for the SIWA request, if the network config provides one.
 * @param upload.sign Wallet message signer (receives the base64 SIWA payload), returning raw signature bytes.
 * @param upload.signTxn Transaction signer for wallets without message signing (universal sign-in fallback).
 * @param upload.onFallback Called before the transaction-based sign-in fallback.
 * @param upload.file Image file to pin.
 * @returns The avatar CID to store on the profile.
 */
export function uploadAvatar(upload: ImageUpload): Promise<string> {
  return withFailureLog('upload-avatar', () => requestImageUpload(upload, 'avatar'))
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

  await ensureSession({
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
    upload = await backendFetch(`${baseUrl}/uploads/metadata`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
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
