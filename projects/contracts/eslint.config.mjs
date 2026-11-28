import { createBaseConfig } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  ignores: ['smart_contracts/artifacts/', '.algokit/'],
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.mts'],
  testFiles: ['**/*.spec.ts', '**/*.test.ts'],
  overrides: [
    {
      files: ['smart_contracts/**/*.algo.spec.ts'],
      rules: {
        '@typescript-eslint/no-unsafe-enum-assignment': 'off',
        '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
      },
    },
  ],
})
