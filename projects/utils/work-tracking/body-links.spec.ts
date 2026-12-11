import { describe, expect, it } from 'vitest'
import { findBodyLinkProblems } from './body-links.js'

const ISSUE_MESSAGE = 'write issues and PRs as bare #123, not in backticks'
const FILE_MESSAGE =
  'write file references in Links as full GitHub links, for example [docs/sdk.md](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md)'
const FILE_LINK = '- [docs/sdk.md](https://github.com/kasakame/kasakame/blob/main/docs/sdk.md)'

describe('findBodyLinkProblems', () => {
  it('accepts bare issue references and full file links', () => {
    expect(findBodyLinkProblems(`## Links\n\n- #123 - related decision\n${FILE_LINK}`)).toStrictEqual([])
  })

  it('rejects a backticked issue reference', () => {
    expect(findBodyLinkProblems('Follows `#123` from the earlier decision.')).toStrictEqual([ISSUE_MESSAGE])
  })

  it('rejects a Links bullet that is only a backticked path', () => {
    expect(findBodyLinkProblems('## Links\n\n- `docs/sdk.md`')).toStrictEqual([FILE_MESSAGE])
  })

  it('rejects a Links bullet that is only a path', () => {
    expect(findBodyLinkProblems('## Links\n\n- docs/sdk.md')).toStrictEqual([FILE_MESSAGE])
  })

  it('reports both problems', () => {
    expect(findBodyLinkProblems('Follows `#123`.\n\n## Links\n\n- `docs/sdk.md`')).toStrictEqual([ISSUE_MESSAGE, FILE_MESSAGE])
  })

  it('accepts code paths outside the Links section', () => {
    expect(findBodyLinkProblems('Create `docs/troubleshooting.md` in the PR.')).toStrictEqual([])
  })

  it('stops at the next heading', () => {
    expect(findBodyLinkProblems('## Links\n\n- #123\n\n## Notes\n\n- docs/sdk.md')).toStrictEqual([])
  })

  it('accepts an empty Links section', () => {
    expect(findBodyLinkProblems('## Links\n\n## Notes\n\n- docs/sdk.md')).toStrictEqual([])
  })

  it('accepts a body without a Links section', () => {
    expect(findBodyLinkProblems('## Context\n\nFollows #123.')).toStrictEqual([])
  })
})
