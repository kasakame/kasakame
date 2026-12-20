import { appEnv } from '../../utils/env'
import { logDebug, logError } from '../log'

const HTTP_OK = 200
const HTTP_UNAUTHORIZED = 401

/**
 * Backend HTTP primitives shared by sign-in, uploads, and profiles.
 */

/**
 * The backend base URL, or empty when not configured (uploads stay unavailable).
 *
 * @returns The `VITE_BACKEND_URL` value, or an empty string.
 */
export function backendUrl(): string {
  return appEnv().VITE_BACKEND_URL ?? ''
}

/**
 * Fetch a backend endpoint with the session cookie attached.
 *
 * @param url Request URL.
 * @param init Optional fetch options.
 * @returns The fetch response.
 */
export function backendFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, credentials: 'include' })
}

/**
 * Base64-encode bytes for JSON request bodies.
 *
 * @param bytes Raw bytes.
 * @returns The base64 string.
 */
function bytesToBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
}

/**
 * The failure for a backend response that reached the server with an unexpected status.
 *
 * @param status HTTP status.
 * @returns The error, with the status in its message.
 */
function statusFailure(status: number): Error {
  return new Error(`Backend request failed with status ${status.toString()}.`)
}

function requestPath(url: string | undefined): string {
  if (url === undefined || url === '') return ''
  try {
    return new URL(url).pathname
  } catch {
    return url.replace(/[?#].*$/u, '')
  }
}

/**
 * Read a response body as JSON, returning null and logging a sanitized error when it is not JSON.
 *
 * @param response Fetch response.
 * @param operation The backend operation that produced the response; omit when parse errors stay quiet.
 * @returns The parsed body, or null.
 */
async function readJson(response: Response, operation?: string): Promise<unknown> {
  try {
    return (await response.json()) as unknown
  } catch {
    if (operation !== undefined) {
      logDebug(operation, new Error('Response body was not valid JSON.'), { path: requestPath(response.url), status: response.status })
    }
    return null
  }
}

interface JsonResponse {
  status: number
  json: unknown
  /** The original network failure when the request never reached the backend. */
  error?: unknown
}

/**
 * POST a JSON body and return the status with the parsed response.
 *
 * @param url Request URL.
 * @param body JSON body.
 * @param operation The backend operation for logs.
 * @param signal Optional abort signal.
 * @returns The status and parsed response; status 0 with the original error when the request fails.
 */
async function postJson(url: string, body: unknown, operation: string, signal?: AbortSignal): Promise<JsonResponse> {
  let response: Response
  try {
    response = await backendFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    })
  } catch (error) {
    logError(operation, error, { path: requestPath(url), status: 0 })
    return { status: 0, json: null, error }
  }
  if (response.status !== HTTP_OK) {
    logError(operation, statusFailure(response.status), { path: requestPath(url), status: response.status })
    return { status: response.status, json: null }
  }
  return { status: response.status, json: await readJson(response, operation) }
}

/**
 * Run one backend operation and log its failure with the operation before rethrowing it unchanged.
 *
 * @param operation The backend operation for logs.
 * @param action The operation body.
 * @returns The operation result.
 */
async function withFailureLog<T>(operation: string, action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    logError(operation, error)
    throw error
  }
}

export { bytesToBase64, HTTP_OK, HTTP_UNAUTHORIZED, postJson, readJson, statusFailure, withFailureLog }
