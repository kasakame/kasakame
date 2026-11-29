import { createBaseConfig, NO_MAGIC_NUMBERS } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  ignores: ['migrations/'],
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts'],
  sonarjs: true,
  testFiles: ['src/**/*.spec.ts', 'src/**/*.test.ts'],
  overrides: [
    {
      files: ['src/**/*.ts'],
      ignores: ['src/**/*.spec.ts', 'src/**/*.test.ts'],
      rules: {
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
