import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { buildOpenApiDocument, main, renderOpenApiSpec } from './spec.ts'

const OPENAPI_PATH = fileURLToPath(new URL('../openapi.yaml', import.meta.url))

describe('backend OpenAPI spec', () => {
  it('matches the committed openapi.yaml', async () => {
    const generated = await renderOpenApiSpec(await buildOpenApiDocument())

    expect(generated).toBe(readFileSync(OPENAPI_PATH, 'utf8'))
  })

  it('rejects unknown arguments', async () => {
    await expect(main(['--bogus'])).rejects.toThrow('unknown argument: --bogus')
  })
})
