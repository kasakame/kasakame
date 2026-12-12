/** A page of sub-issues and its pagination cursor. */
export interface SubIssueConnection {
  nodes: { number: number; state: string }[]
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
}

/**
 * Collect every sub-issue across pages.
 *
 * @param first The first page from the epic query.
 * @param fetchNext Fetch the page after a cursor.
 * @returns All sub-issues in order.
 */
export async function collectSubIssues(
  first: SubIssueConnection,
  fetchNext: (after: string) => Promise<SubIssueConnection>,
): Promise<SubIssueConnection['nodes']> {
  const nodes = [...first.nodes]
  let page = first
  while (page.pageInfo.hasNextPage) {
    if (page.pageInfo.endCursor === null) throw new Error('GitHub returned a next page without a cursor')
    page = await fetchNext(page.pageInfo.endCursor)
    nodes.push(...page.nodes)
  }
  return nodes
}
