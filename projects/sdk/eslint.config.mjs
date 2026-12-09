import vitest from '@vitest/eslint-plugin'
import checkFile from 'eslint-plugin-check-file'
import n from 'eslint-plugin-n'
import { createBaseConfig, NO_MAGIC_NUMBERS, NODE_RULES } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  ignores: ['src/generated/'],
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts'],
  sonarjs: true,
  unicorn: true,
  testFiles: ['**/*.spec.ts', '**/*.test.ts', 'src/**/test-fixtures.ts', 'src/test/**'],
  testPlugins: { vitest },
  testRules: {
    ...vitest.configs.recommended.rules,
    'vitest/require-mock-type-parameters': 'error',
    '@typescript-eslint/no-unsafe-type-assertion': 'error',
  },
  overrides: [
    {
      files: ['**/*.ts'],
      settings: { 'import/resolver': { typescript: true } },
    },
    {
      files: ['src/index.ts'],
      rules: {
        'jsdoc/require-file-overview': [
          'error',
          {
            tags: {
              packageDocumentation: { initialCommentsOnly: true, mustExist: true, preventDuplicates: true },
            },
          },
        ],
      },
    },
    {
      // Committed claim-tree vectors are generated data; docs would be overwritten.
      files: ['src/**/*.ts'],
      ignores: ['src/**/*.spec.ts', 'src/**/test-fixtures.ts', 'src/test/**', 'src/claim-tree/claim-tree.vectors.ts'],
      rules: {
        'jsdoc/require-jsdoc': [
          'error',
          {
            publicOnly: true,
            contexts: ['FunctionDeclaration', 'ClassDeclaration', 'TSInterfaceDeclaration', 'TSTypeAliasDeclaration', 'TSEnumDeclaration'],
          },
        ],
      },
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
      ignores: [
        'src/**/*.spec.ts',
        'src/**/test-fixtures.ts',
        'src/test/**',
        'src/chain/clients.ts',
        'src/codes.ts',
        'src/errors.ts',
        'src/index.ts',
        'src/runtime/specs-version.ts',
      ],
      rules: {
        'import/no-restricted-paths': [
          'error',
          {
            basePath: import.meta.dirname,
            zones: [
              { target: './src', from: './src/generated' },
              { target: './src/runtime', from: './src/chain' },
              { target: './src/runtime', from: ['./src/claim-tree', './src/campaigns', './src/transactions'] },
              { target: './src/chain', from: ['./src/claim-tree', './src/campaigns', './src/transactions'] },
              { target: './src/claim-tree', from: './src/campaigns' },
              { target: './src/claim-tree', from: './src/transactions' },
              { target: './src/campaigns', from: './src/transactions' },
            ],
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
    {
      files: ['src/operations.ts'],
      rules: {
        // One operation constant per public action; splitting them would fragment the registry.
        'max-lines': 'off',
      },
    },
    {
      files: ['spec/declarations.ts'],
      rules: {
        // Spec declarations mirror the operation table one entry per operation.
        'max-lines': 'off',
      },
    },
    {
      files: ['src/errors.ts'],
      rules: {
        // The taxonomy data and the classifier are one module; splitting them adds a re-export hop without a boundary.
        'max-lines': 'off',
      },
    },
  ],
})
