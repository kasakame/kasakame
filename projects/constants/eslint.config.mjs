import vitest from '@vitest/eslint-plugin'
import { createBaseConfig } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts'],
  sonarjs: true,
  unicorn: true,
  testFiles: ['src/**/*.spec.ts'],
  testPlugins: { vitest },
  overrides: [
    {
      files: ['src/**/*.ts'],
      ignores: ['src/**/*.spec.ts'],
      rules: {
        '@typescript-eslint/explicit-module-boundary-types': 'error',
        'import/no-extraneous-dependencies': ['error', { devDependencies: false }],
      },
    },
  ],
})
