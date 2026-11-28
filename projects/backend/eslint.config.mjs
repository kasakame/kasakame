import { createBaseConfig } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  ignores: ['migrations/'],
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts', 'vitest.global-setup.ts'],
})
