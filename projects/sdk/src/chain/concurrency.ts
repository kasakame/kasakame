// Keep concurrent indexer reads small enough that a large replay or list does not trip the rate limit.
export const INDEXER_CONCURRENCY = 16

/**
 * Map items concurrently in fixed-size chunks, preserving order.
 *
 * @param items Items to load.
 * @param load Loader for one item.
 * @param chunk Maximum in-flight loaders.
 * @returns Results in item order.
 */
export async function mapInChunks<T, R>(items: readonly T[], load: (item: T) => Promise<R>, chunk = INDEXER_CONCURRENCY): Promise<R[]> {
  const results: R[] = []
  for (let index = 0; index < items.length; index += chunk) {
    results.push(...(await Promise.all(items.slice(index, index + chunk).map(load))))
  }
  return results
}
