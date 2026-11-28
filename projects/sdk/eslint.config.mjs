import { createBaseConfig } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  ignores: ['src/generated/'],
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts', 'vitest.setup.ts'],
  testFiles: ['**/*.spec.ts', '**/*.test.ts', 'src/**/test-fixtures.ts'],
})
