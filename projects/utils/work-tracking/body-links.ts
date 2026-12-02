const CODE_ISSUE_REF = /`#\d+`/u
const INERT_LINKS_BULLET = /^- (?:`[^`]+`|[\w.-]+\/[\w./-]*|[\w.-]+\.(?:md|mts|ts|tsx|js|jsx|json|ya?ml))\s*$/mu

const FILE_LINK_EXAMPLE =
  'write file references in Links as full GitHub links, for example [docs/sdk.md](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md)'

const linksSection = (body: string): string => {
  const heading = /^## Links\s*$/mu.exec(body)
  if (!heading) return ''
  const rest = body.slice(heading.index + heading[0].length)
  const next = /^## /mu.exec(rest)
  return next ? rest.slice(0, next.index) : rest
}

export const findBodyLinkProblems = (body: string): string[] => {
  const problems: string[] = []
  if (CODE_ISSUE_REF.test(body)) problems.push('write issues and PRs as bare #123, not in backticks')
  if (INERT_LINKS_BULLET.test(linksSection(body))) problems.push(FILE_LINK_EXAMPLE)
  return problems
}
