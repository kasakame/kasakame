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
 */
export async function eachPage<T>(
  fetchPage: (nextToken: string | undefined) => Promise<Page<T>>,
  visit: (items: T[]) => void | Promise<void>,
  options: PageOptions = {},
): Promise<void> {
  let nextToken: string | undefined
  let pages = 0
  const seen = new Set<string>()
  for (;;) {
    const tokenForPage = nextToken
    const page = await retryTransient(() => fetchPage(tokenForPage))
    pages += 1
    await visit(page.items)
    const token = page.nextToken
    if (token === undefined || token === '' || seen.has(token)) return
    if (options.maxPages !== undefined && pages >= options.maxPages) return
    seen.add(token)
    nextToken = token
  }
}
