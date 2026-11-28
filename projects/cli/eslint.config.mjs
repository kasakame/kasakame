import comments from '@eslint-community/eslint-plugin-eslint-comments'
import vitest from '@vitest/eslint-plugin'
import { createBaseConfig } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts'],
  testFiles: ['**/*.spec.ts', '**/*.test.ts', 'test/**/*.ts'],
  testPlugins: { vitest },
  testRules: {
    ...vitest.configs.recommended.rules,
    'vitest/expect-expect': ['error', { assertFunctionNames: ['expect*'] }],
    '@typescript-eslint/no-unsafe-assignment': 'off',
  },
  extraPlugins: { '@eslint-community/eslint-plugin-eslint-comments': comments },
  extraRules: {
    '@eslint-community/eslint-plugin-eslint-comments/no-unlimited-disable': 'error',
    '@eslint-community/eslint-plugin-eslint-comments/require-description': 'error',
  },
})
