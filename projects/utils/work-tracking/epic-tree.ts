/** An open epic with its parent component and child counts. */
export interface EpicIssue {
  number: number
  title: string
  parent: { number: number; title: string } | null
  subIssuesSummary: { total: number; completed: number }
}

/**
 * Group epics by component and report epics whose parent is missing or unknown.
 *
 * @param epics The open epics.
 * @param componentNames The configured component names.
 * @returns The grouped epics and the parent errors.
 */
export function groupEpics(
  epics: EpicIssue[],
  componentNames: ReadonlySet<string>,
): { byComponent: Map<string, EpicIssue[]>; errors: string[] } {
  const byComponent = new Map<string, EpicIssue[]>()
  const errors: string[] = []
  for (const epic of epics) {
    if (epic.parent === null) {
      errors.push(`epic #${String(epic.number)} has no parent component`)
      continue
    }
    const { title } = epic.parent
    if (!componentNames.has(title)) {
      errors.push(`epic #${String(epic.number)} has parent ${title}, which is not in the config`)
      continue
    }
    const list = byComponent.get(title) ?? []
    list.push(epic)
    byComponent.set(title, list)
  }
  return { byComponent, errors }
}
