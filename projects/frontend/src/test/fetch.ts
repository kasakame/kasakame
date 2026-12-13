import { vi } from 'vitest'

/** The `Response` fields the API client reads; tests return plain objects instead of real responses. */
export interface FetchResult {
  ok?: boolean
  status?: number
  headers?: Headers
  body?: ReadableStream<Uint8Array> | null
  json: () => Promise<unknown>
}

const encoder = new TextEncoder()

/**
 * A single-chunk response body stream.
 *
 * @param text Raw body text.
 * @returns The body stream.
 */
export function textBody(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text))
      controller.close()
    },
  })
}

/**
 * JSON body and parser fields shared by response doubles.
 *
 * @param value JSON-serializable value.
 * @returns The body stream and json parser.
 */
export function jsonResponse(value: unknown): Pick<FetchResult, 'body' | 'json'> {
  return { body: textBody(JSON.stringify(value)), json: () => Promise.resolve(value) }
}

/**
 * A `fetch` mock whose calls and results stay type-checked.
 *
 * @returns A typed `fetch` mock.
 */
export function mockFetch() {
  return vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<FetchResult>>()
}
