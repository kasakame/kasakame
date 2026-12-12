import vitest from '@vitest/eslint-plugin'
import checkFile from 'eslint-plugin-check-file'
import n from 'eslint-plugin-n'
import { createBaseConfig, NO_MAGIC_NUMBERS, NODE_RULES } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  allowDefaultProject: ['eslint.config.mjs', 'eslint.markdown.config.mjs', 'testing/path-order-sequencer.mjs', 'vitest.config.ts'],
  testFiles: ['**/*.spec.ts'],
  testPlugins: { vitest },
  testRules: {
    ...vitest.configs.recommended.rules,
    'vitest/require-mock-type-parameters': 'error',
  },
  overrides: [
    {
      files: ['**/*.ts'],
      plugins: { n },
      rules: {
        ...NODE_RULES,
        // Release scripts are entry points; their exit codes are part of the interface.
        'n/no-process-exit': 'off',
        // Tooling scripts use synchronous filesystem calls deliberately.
        'n/no-sync': 'off',
      },
    },
    {
      files: ['testing/**/*.ts'],
      rules: {
        '@typescript-eslint/no-magic-numbers': NO_MAGIC_NUMBERS,
      },
    },
    {
      files: ['release/smoke/constants.ts'],
      rules: {
        // The smoke test resolves the source entry to prove the shipped package exposes it.
        'no-restricted-imports': [
          'error',
          {
            patterns: [{ group: ['@kasakame/*/src/*', '@kasakame/*/dist/*'], message: 'Import the package entry point.' }],
          },
        ],
      },
    },
    {
      files: ['testing/path-order-sequencer.mjs'],
      rules: {
        // Plain JS config helper: the .d.mts carries the types, so its untyped params stay `any`.
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-return': 'off',
        '@typescript-eslint/no-unsafe-call': 'off',
        '@typescript-eslint/no-unsafe-member-access': 'off',
      },
    },
    {
      files: ['**/*.spec.ts'],
      rules: {
        '@typescript-eslint/no-magic-numbers': 'off',
      },
    },
    {
      files: ['**/*.ts'],
      plugins: { 'check-file': checkFile },
      rules: {
        'check-file/filename-naming-convention': ['error', { '**/*.ts': 'KEBAB_CASE' }, { ignoreMiddleExtensions: true }],
        'check-file/folder-naming-convention': ['error', { '**/': 'KEBAB_CASE' }],
      },
    },
  ],
})
