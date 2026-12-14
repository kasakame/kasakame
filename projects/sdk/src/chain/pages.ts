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

/** One page walk's outcome. */
export interface PageWalk {
  /** True when `maxPages` stopped the walk. */
  truncated: boolean
  /** True when a visitor returned false to stop the walk. */
  stopped: boolean
}

/**
 * Walk a paginated indexer query, stopping on an absent, empty, or repeated token, a visitor stop, or a transient failure.
 *
 * @param fetchPage Fetch one page, optionally continuing from a token.
 * @param visit Called once per page in order; return false to stop after that page.
 * @param options Optional page bound.
 * @returns Whether the page cap or a visitor stopped the walk.
 */
export async function eachPage<T>(
  fetchPage: (nextToken: string | undefined) => Promise<Page<T>>,
  visit: (items: T[]) => unknown,
  options: PageOptions = {},
): Promise<PageWalk> {
  let nextToken: string | undefined
  let pages = 0
  const seen = new Set<string>()
  for (;;) {
    const tokenForPage = nextToken
    const page = await retryTransient(() => fetchPage(tokenForPage))
    pages += 1
    if ((await visit(page.items)) === false) return { truncated: false, stopped: true }
    const token = page.nextToken
    if (token === undefined || token === '' || seen.has(token)) return { truncated: false, stopped: false }
    if (options.maxPages !== undefined && pages >= options.maxPages) return { truncated: true, stopped: false }
    seen.add(token)
    nextToken = token
  }
}
