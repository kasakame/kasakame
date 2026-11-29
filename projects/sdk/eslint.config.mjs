import comments from '@eslint-community/eslint-plugin-eslint-comments'
import vitest from '@vitest/eslint-plugin'
import { createBaseConfig } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  ignores: ['src/generated/'],
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts'],
  sonarjs: true,
  testFiles: ['**/*.spec.ts', '**/*.test.ts', 'src/**/test-fixtures.ts'],
  testPlugins: { vitest },
  testRules: {
    ...vitest.configs.recommended.rules,
    // Tests keep unsafe casts until the typed-mock tickets replace them.
    '@typescript-eslint/no-unsafe-type-assertion': 'off',
    '@typescript-eslint/no-unsafe-return': 'off',
    '@typescript-eslint/no-unsafe-assignment': 'off',
  },
  extraPlugins: { '@eslint-community/eslint-plugin-eslint-comments': comments },
  extraRules: {
    '@eslint-community/eslint-plugin-eslint-comments/no-unlimited-disable': 'error',
    '@eslint-community/eslint-plugin-eslint-comments/require-description': 'error',
  },
  overrides: [
    {
      files: ['src/**/*.ts'],
      ignores: ['src/**/*.spec.ts', 'src/**/test-fixtures.ts', 'src/test/**'],
      rules: {
        '@typescript-eslint/explicit-module-boundary-types': 'error',
        '@typescript-eslint/no-unsafe-type-assertion': 'error',
        'import/no-extraneous-dependencies': ['error', { devDependencies: false }],
      },
    },
  ],
})
