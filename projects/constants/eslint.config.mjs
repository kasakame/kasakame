import vitest from '@vitest/eslint-plugin'
import checkFile from 'eslint-plugin-check-file'
import { createBaseConfig } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts'],
  testFiles: ['src/**/*.spec.ts'],
  testPlugins: { vitest },
  testRules: {
    ...vitest.configs.recommended.rules,
    'vitest/require-mock-type-parameters': 'error',
  },
  overrides: [
    {
      files: ['**/*.ts'],
      settings: { 'import/resolver': { typescript: true } },
    },
    {
      files: ['src/**/*.ts'],
      ignores: ['src/**/*.spec.ts'],
      rules: {
        '@typescript-eslint/explicit-module-boundary-types': 'error',
        'import/no-extraneous-dependencies': ['error', { devDependencies: false }],
      },
    },
    {
      files: ['**/*.ts'],
      plugins: { 'check-file': checkFile },
      rules: {
        'check-file/filename-naming-convention': ['error', { '**/*.ts': 'KEBAB_CASE' }, { ignoreMiddleExtensions: true }],
        'check-file/folder-naming-convention': ['error', { '**/': 'KEBAB_CASE' }],
      },
    },
  ],
})
