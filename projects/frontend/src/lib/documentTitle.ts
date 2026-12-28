const BASE_TITLE = 'kasakame'

/**
 * Format the browser document title with the product name.
 *
 * @param page Active view or campaign title; omit for Browse.
 * @returns Document title.
 */
export function documentTitle(page?: string): string {
  return page === undefined || page === '' ? BASE_TITLE : `${page} · ${BASE_TITLE}`
}
