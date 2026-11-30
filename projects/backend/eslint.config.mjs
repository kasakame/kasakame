import vitest from '@vitest/eslint-plugin'
import checkFile from 'eslint-plugin-check-file'
import n from 'eslint-plugin-n'
import security from 'eslint-plugin-security'
import { createBaseConfig, NO_MAGIC_NUMBERS, NODE_RULES, SECURITY_RULES } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  ignores: ['migrations/'],
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts'],
  sonarjs: true,
  unicorn: true,
  testFiles: ['src/**/*.spec.ts', 'src/**/*.test.ts', 'src/test-fixtures.ts'],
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
      ignores: ['src/**/*.spec.ts', 'src/**/*.test.ts', 'src/test-fixtures.ts'],
      plugins: { n, security },
      rules: {
        ...NODE_RULES,
        ...SECURITY_RULES,
        '@typescript-eslint/explicit-module-boundary-types': 'error',
        '@typescript-eslint/no-magic-numbers': NO_MAGIC_NUMBERS,
        '@typescript-eslint/no-unsafe-type-assertion': 'error',
        'import/no-extraneous-dependencies': ['error', { devDependencies: false }],
        'import/no-restricted-paths': [
          'error',
          {
            basePath: import.meta.dirname,
            zones: [{ target: ['./src/auth', './src/profiles', './src/uploads'], from: './src/app.ts' }],
          },
        ],
        'no-console': 'error',
      },
    },
    {
      files: ['src/**/*.spec.ts', 'src/**/*.test.ts'],
      rules: {
        // Tests keep unsafe casts until their typed fixtures replace them.
        '@typescript-eslint/no-unsafe-type-assertion': 'off',
      },
    },
    {
      files: ['src/**/*.ts'],
      plugins: { 'check-file': checkFile },
      rules: {
        'check-file/filename-naming-convention': ['error', { 'src/**/*.ts': 'KEBAB_CASE' }, { ignoreMiddleExtensions: true }],
        'check-file/folder-naming-convention': ['error', { 'src/**/': 'KEBAB_CASE' }],
      },
    },
  ],
})
