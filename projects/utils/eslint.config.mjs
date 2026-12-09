import vitest from '@vitest/eslint-plugin'
import checkFile from 'eslint-plugin-check-file'
import n from 'eslint-plugin-n'
import { createBaseConfig, NO_MAGIC_NUMBERS, NODE_RULES } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  allowDefaultProject: ['eslint.config.mjs', 'eslint.markdown.config.mjs', 'vitest.config.ts'],
  sonarjs: true,
  unicorn: true,
  // Older utils specs predate the Vitest rules; the new claim-tree spec is linted with them.
  testFiles: ['testing/claim-tree/**/*.spec.ts'],
  testPlugins: { vitest },
  testRules: {
    ...vitest.configs.recommended.rules,
    'vitest/require-mock-type-parameters': 'error',
    '@typescript-eslint/no-unsafe-type-assertion': 'error',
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
