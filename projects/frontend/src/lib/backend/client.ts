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
  const env: Record<string, string | undefined> = {
    // Browser-only builds have no process object; vitest always runs under node.
    /* v8 ignore next */
    ...(typeof process === 'undefined' ? {} : process.env),
    ...import.meta.env,
  }
  return env.VITE_BACKEND_URL ?? ''
}

/**
 * Narrow an unknown value to a string-keyed record.
 *
 * @param value Value to check.
 * @returns True for non-null objects.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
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
 * Read a response body as JSON, returning null when it is not JSON.
 *
 * @param response Fetch response.
 * @returns The parsed body, or null.
 */
async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown
  } catch {
    return null
  }
}

/**
 * POST a JSON body and return the status with the parsed response.
 *
 * @param url Request URL.
 * @param body JSON body.
 * @returns The status and parsed response; status 0 when the request fails.
 */
async function postJson(url: string, body: unknown): Promise<{ status: number; json: unknown }> {
  let response: Response
  try {
    response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  } catch {
    return { status: 0, json: null }
  }
  return { status: response.status, json: await readJson(response) }
}

export { HTTP_OK, HTTP_UNAUTHORIZED, bytesToBase64, isRecord, postJson, readJson }
