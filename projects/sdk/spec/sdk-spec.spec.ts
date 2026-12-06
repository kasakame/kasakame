import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { buildSpec } from '../scripts/spec.js'

const committed: unknown = parse(readFileSync(new URL('../sdk-spec.yaml', import.meta.url), 'utf8'))

describe('sdk-spec.yaml', () => {
  it('matches the SDK source', () => {
    expect(committed).toStrictEqual(buildSpec())
  })
})
