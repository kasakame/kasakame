import { vi } from 'vitest'

/** The `Response` fields the API client reads; tests return plain objects instead of real responses. */
export interface FetchResult {
  ok?: boolean
  status?: number
  headers?: Headers
  json: () => Promise<unknown>
}

/**
 * A `fetch` mock whose calls and results stay type-checked.
 *
 * @returns A typed `fetch` mock.
 */
export function mockFetch() {
  return vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<FetchResult>>()
}
