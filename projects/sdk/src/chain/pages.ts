import { retryTransient } from './retry.js'

/** One indexer page: its items and the token for the next page. */
export interface Page<T> {
  items: T[]
  nextToken: string | undefined
}

/** Page iteration bounds. */
export interface PageOptions {
  /** Stop after this many pages. */
  maxPages?: number
}

/**
 * Walk a paginated indexer query, stopping on an absent, empty, or repeated token and retrying transient failures.
 *
 * @param fetchPage Fetch one page, optionally continuing from a token.
 * @param visit Called once per page in order.
 * @param options Optional page bound.
 * @returns Whether the page cap stopped the walk.
 */
export async function eachPage<T>(
  fetchPage: (nextToken: string | undefined) => Promise<Page<T>>,
  visit: (items: T[]) => void | Promise<void>,
  options: PageOptions = {},
): Promise<{ truncated: boolean }> {
  let nextToken: string | undefined
  let pages = 0
  const seen = new Set<string>()
  for (;;) {
    const tokenForPage = nextToken
    const page = await retryTransient(() => fetchPage(tokenForPage))
    pages += 1
    await visit(page.items)
    const token = page.nextToken
    if (token === undefined || token === '' || seen.has(token)) return { truncated: false }
    if (options.maxPages !== undefined && pages >= options.maxPages) return { truncated: true }
    seen.add(token)
    nextToken = token
  }
}
