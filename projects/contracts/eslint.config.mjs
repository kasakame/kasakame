import comments from '@eslint-community/eslint-plugin-eslint-comments'
import vitest from '@vitest/eslint-plugin'
import checkFile from 'eslint-plugin-check-file'
import { createBaseConfig, NO_MAGIC_NUMBERS } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  ignores: ['smart_contracts/artifacts/', '.algokit/'],
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.mts'],
  sonarjs: true,
  unicorn: true,
  // AVM program shape is pinned by the compiled-size and program-hash checks; style rewrites would change it.
  styleIgnores: ['smart_contracts/**/*.algo.ts'],
  testFiles: ['**/*.spec.ts', '**/*.test.ts', 'test/**/*.ts'],
  testPlugins: { vitest },
  testRules: {
    ...vitest.configs.recommended.rules,
    // Tests keep unsafe casts until the typed-mock tickets replace them.
    '@typescript-eslint/no-unsafe-type-assertion': 'off',
    // Contract tests assert through shared flow helpers; name the ones the rule cannot follow.
    'vitest/expect-expect': ['error', { assertFunctionNames: ['expect*', 'assert*', 'runSequence'] }],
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
      files: ['smart_contracts/**/*.ts'],
      ignores: ['smart_contracts/**/*.spec.ts'],
      rules: {
        '@typescript-eslint/no-magic-numbers': NO_MAGIC_NUMBERS,
        '@typescript-eslint/no-unsafe-type-assertion': 'error',
      },
    },
    {
      files: ['smart_contracts/**/*.ts'],
      ignores: ['smart_contracts/**/*.spec.ts'],
      rules: {
        'import/no-restricted-paths': [
          'error',
          {
            basePath: import.meta.dirname,
            zones: [
              { target: './smart_contracts', from: './deploy' },
              { target: './smart_contracts', from: './scripts' },
              { target: './smart_contracts', from: './test' },
            ],
          },
        ],
      },
    },
    {
      files: ['smart_contracts/**/*.algo.ts'],
      rules: {
        // AVM methods are constrained by the ABI and the pinned compiled size, not style; a signature or statement split changes the program.
        'max-lines': 'off',
        'max-params': 'off',
        'max-statements': 'off',
      },
    },
    {
      files: ['smart_contracts/**/*.algo.spec.ts'],
      rules: {
        '@typescript-eslint/no-unsafe-enum-assignment': 'off',
        '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
      },
    },
    {
      files: ['**/*.ts'],
      plugins: { 'check-file': checkFile },
      rules: {
        'check-file/filename-naming-convention': ['error', { '**/*.ts': 'KEBAB_CASE' }, { ignoreMiddleExtensions: true }],
      },
    },
    {
      files: ['test/*.test.ts', 'test/[0-9][0-9]-*.spec.ts'],
      rules: {
        'check-file/filename-naming-convention': [
          'error',
          {
            'test/*.test.ts': '[0-9][0-9]-*',
            'test/[0-9][0-9]-*.spec.ts': '[0-9][0-9]-*',
          },
          { ignoreMiddleExtensions: true },
        ],
      },
    },
    {
      files: ['**/*.ts'],
      ignores: ['smart_contracts/**'],
      rules: {
        'check-file/folder-naming-convention': ['error', { '**/': 'KEBAB_CASE' }],
      },
    },
    {
      files: ['smart_contracts/**/*.ts'],
      rules: {
        'check-file/folder-naming-convention': ['error', { 'smart_contracts/**/': 'SNAKE_CASE' }],
      },
    },
  ],
})
