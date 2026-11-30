import comments from '@eslint-community/eslint-plugin-eslint-comments'
import vitest from '@vitest/eslint-plugin'
import checkFile from 'eslint-plugin-check-file'
import n from 'eslint-plugin-n'
import security from 'eslint-plugin-security'
import { createBaseConfig, NO_MAGIC_NUMBERS, NODE_RULES, SECURITY_RULES } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts'],
  sonarjs: true,
  unicorn: true,
  testFiles: ['**/*.spec.ts', '**/*.test.ts', 'test/**/*.ts'],
  testPlugins: { vitest },
  testRules: {
    ...vitest.configs.recommended.rules,
    'vitest/require-mock-type-parameters': 'error',
    '@typescript-eslint/no-unsafe-type-assertion': 'error',
    'vitest/expect-expect': ['error', { assertFunctionNames: ['expect*'] }],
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
      plugins: { n, security },
      rules: {
        ...NODE_RULES,
        ...SECURITY_RULES,
        // The CLI intentionally reads the session and mnemonic files the user names.
        'security/detect-non-literal-fs-filename': 'off',
        // The CLI reads its mnemonic and session file synchronously at startup; no server event loop to block.
        'n/no-sync': 'off',
        '@typescript-eslint/explicit-module-boundary-types': 'error',
        '@typescript-eslint/no-magic-numbers': NO_MAGIC_NUMBERS,
        '@typescript-eslint/no-unsafe-type-assertion': 'error',
        'import/no-extraneous-dependencies': ['error', { devDependencies: false }],
        'import/no-restricted-paths': [
          'error',
          {
            basePath: import.meta.dirname,
            zones: [
              { target: './src/commands', from: './src/app' },
              { target: './src/auth', from: './src/app' },
              { target: './src/auth', from: './src/commands' },
            ],
          },
        ],
      },
    },
    {
      files: ['src/index.ts'],
      rules: {
        // The entry point maps the run result to the process exit code.
        'n/no-process-exit': 'off',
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
  ],
})
