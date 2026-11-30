import n from 'eslint-plugin-n'
import security from 'eslint-plugin-security'
import { createBaseConfig, NO_MAGIC_NUMBERS, NODE_RULES, SECURITY_RULES } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  ignores: ['migrations/'],
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts'],
  sonarjs: true,
  unicorn: true,
  testFiles: ['src/**/*.spec.ts', 'src/**/*.test.ts', 'src/test-fixtures.ts'],
  overrides: [
    {
      files: ['src/**/*.ts'],
      ignores: ['src/**/*.spec.ts', 'src/**/*.test.ts', 'src/test-fixtures.ts'],
      plugins: { n, security },
      rules: {
        ...NODE_RULES,
        ...SECURITY_RULES,
        '@typescript-eslint/no-magic-numbers': NO_MAGIC_NUMBERS,
        '@typescript-eslint/no-unsafe-type-assertion': 'error',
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
  ],
})
