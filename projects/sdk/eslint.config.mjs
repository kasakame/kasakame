import comments from '@eslint-community/eslint-plugin-eslint-comments'
import vitest from '@vitest/eslint-plugin'
import checkFile from 'eslint-plugin-check-file'
import n from 'eslint-plugin-n'
import { createBaseConfig, NO_MAGIC_NUMBERS, NODE_RULES } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  ignores: ['src/generated/'],
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts'],
  sonarjs: true,
  unicorn: true,
  testFiles: ['**/*.spec.ts', '**/*.test.ts', 'src/**/test-fixtures.ts'],
  testPlugins: { vitest },
  testRules: {
    ...vitest.configs.recommended.rules,
    'vitest/require-mock-type-parameters': 'error',
    '@typescript-eslint/no-unsafe-type-assertion': 'error',
  },
  extraPlugins: { '@eslint-community/eslint-plugin-eslint-comments': comments },
  extraRules: {
    '@eslint-community/eslint-plugin-eslint-comments/no-unlimited-disable': 'error',
    '@eslint-community/eslint-plugin-eslint-comments/require-description': 'error',
  },
  overrides: [
    {
      files: ['**/*.ts'],
      settings: { 'import/resolver': { typescript: true } },
    },
    {
      files: ['src/**/*.ts'],
      ignores: ['src/**/*.spec.ts', 'src/**/test-fixtures.ts', 'src/test/**'],
      plugins: { n },
      rules: {
        ...NODE_RULES,
        '@typescript-eslint/explicit-module-boundary-types': 'error',
        '@typescript-eslint/no-magic-numbers': NO_MAGIC_NUMBERS,
        '@typescript-eslint/no-unsafe-type-assertion': 'error',
        'import/no-extraneous-dependencies': ['error', { devDependencies: false }],
        'no-console': 'error',
      },
    },
    {
      files: ['src/**/*.ts'],
      ignores: ['src/**/*.spec.ts', 'src/**/test-fixtures.ts', 'src/test/**', 'src/transactions/clients.ts'],
      rules: {
        'import/no-restricted-paths': [
          'error',
          {
            basePath: import.meta.dirname,
            zones: [{ target: './src', from: './src/generated' }],
          },
        ],
      },
    },
    {
      files: ['src/**/*.ts', 'test/*.test.ts'],
      plugins: { 'check-file': checkFile },
      rules: {
        'check-file/filename-naming-convention': [
          'error',
          {
            'src/**/*.ts': 'KEBAB_CASE',
            'test/*.test.ts': '[0-9][0-9]-*',
          },
          { ignoreMiddleExtensions: true },
        ],
        'check-file/folder-naming-convention': ['error', { 'src/**/': 'KEBAB_CASE' }],
      },
    },
    {
      files: ['src/claim-tree/claim-tree.vectors.ts'],
      rules: {
        // Committed differential vectors are one data table, not logic to split.
        'max-lines': 'off',
      },
    },
  ],
})
