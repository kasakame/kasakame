import { createRequire } from 'node:module'
import path from 'node:path'

/**
 * Build the shared ESLint config for one project, resolving plugins from that project's install.
 *
 * @param {string} projectDir Absolute project directory.
 * @param {object} [options] Project-specific files, globals, ignores, test relaxations, and extra blocks.
 * @returns {import('eslint').Linter.Config[]} Flat config blocks.
 */
export function createBaseConfig(projectDir, options = {}) {
  const require = createRequire(path.join(projectDir, 'package.json'))
  const js = require('@eslint/js')
  const tseslint = require('typescript-eslint')
  const jsdocModule = require('eslint-plugin-jsdoc')
  const jsdoc = jsdocModule.default ?? jsdocModule
  const importPlugin = require('eslint-plugin-import')
  const prettier = require('eslint-config-prettier')
  const globals = require('globals')
  const { defineConfig } = require('eslint/config')

  const {
    files = ['**/*.{js,mjs,cjs,ts,mts,cts}'],
    globals: projectGlobals = globals.node,
    ignores = [],
    allowDefaultProject = ['eslint.config.mjs'],
    testFiles,
    testRules = {},
    overrides = [],
  } = options

  const testConfig = testFiles
    ? [
        {
          files: testFiles,
          languageOptions: {
            globals: { ...projectGlobals, ...globals.vitest },
          },
          rules: {
            // Vitest mocks return any; keep test files from fighting the type-checker.
            '@typescript-eslint/no-unsafe-assignment': 'off',
            '@typescript-eslint/no-unsafe-return': 'off',
            '@typescript-eslint/no-unsafe-member-access': 'off',
            '@typescript-eslint/no-unsafe-call': 'off',
            '@typescript-eslint/no-unsafe-argument': 'off',
            ...testRules,
          },
        },
      ]
    : []

  return defineConfig([
    { ignores: ['node_modules/', 'dist/', 'coverage/', ...ignores] },
    {
      files,
      extends: [js.configs.recommended, ...tseslint.configs.strictTypeChecked],
      languageOptions: {
        globals: projectGlobals,
        parserOptions: {
          projectService: { allowDefaultProject },
          tsconfigRootDir: projectDir,
        },
      },
      linterOptions: { reportUnusedDisableDirectives: 'error' },
      rules: {
        '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
        '@typescript-eslint/consistent-type-imports': 'error',
        '@typescript-eslint/require-array-sort-compare': 'error',
        // A default clause owns the remaining union members.
        '@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: true }],
        eqeqeq: 'error',
        '@typescript-eslint/no-non-null-assertion': 'error',
      },
    },
    {
      files,
      plugins: { jsdoc },
      rules: {
        ...jsdoc.configs['flat/recommended-typescript-error'].rules,
        'jsdoc/require-jsdoc': ['error', { publicOnly: true }],
        'jsdoc/require-returns': ['error', { publicOnly: true }],
        // Match prettier-plugin-jsdoc: one blank line between the description and the first tag.
        'jsdoc/tag-lines': ['error', 'never', { startLines: 1 }],
      },
    },
    {
      files,
      plugins: { import: importPlugin },
      rules: {
        // Resolution rules stay off: tsc validates modules, and the node resolver cannot read exports-only packages.
        'import/no-duplicates': 'error',
        'import/no-named-as-default': 'error',
        'import/no-named-as-default-member': 'error',
      },
    },
    ...testConfig,
    ...overrides,
    prettier,
  ])
}
