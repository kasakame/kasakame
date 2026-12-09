import { createRequire } from 'node:module'
import path from 'node:path'

const SONAR_RULES = {
  'sonarjs/cognitive-complexity': ['error', 15],
  'sonarjs/no-all-duplicated-branches': 'error',
  'sonarjs/no-collapsible-if': 'error',
  'sonarjs/no-commented-code': 'error',
  'sonarjs/no-duplicated-branches': 'error',
  'sonarjs/no-element-overwrite': 'error',
  'sonarjs/no-extra-arguments': 'error',
  'sonarjs/no-identical-conditions': 'error',
  'sonarjs/no-identical-expressions': 'error',
  'sonarjs/no-identical-functions': 'error',
  'sonarjs/no-ignored-return': 'error',
  'sonarjs/no-nested-functions': ['error', { threshold: 5 }],
  'sonarjs/no-unthrown-error': 'error',
  'sonarjs/no-unused-collection': 'error',
  'sonarjs/prefer-immediate-return': 'error',
  'sonarjs/prefer-single-boolean-return': 'error',
}

/** Shared no-magic-numbers options: source literals outside this allowlist become named constants. */
export const NO_MAGIC_NUMBERS = [
  'error',
  {
    ignore: [0, 1, -1, '0n', '1n', '-1n'],
    ignoreArrayIndexes: true,
    ignoreDefaultValues: true,
    ignoreEnums: true,
    ignoreNumericLiteralTypes: true,
    ignoreReadonlyClassProperties: true,
    ignoreTypeIndexes: true,
  },
]

/** Node rules for the four Node projects; scripts and tests keep their own scope. */
export const NODE_RULES = {
  'n/no-deprecated-api': 'error',
  'n/no-unpublished-import': 'error',
  'n/no-extraneous-import': 'error',
  'n/no-process-exit': 'error',
  'n/no-sync': 'error',
}

/** Security rules for the backend and CLI; object injection stays off because its hits are array indexes and fixed field lists. */
export const SECURITY_RULES = {
  'security/detect-bidi-characters': 'error',
  'security/detect-child-process': 'error',
  'security/detect-eval-with-expression': 'error',
  'security/detect-invisible-characters': 'error',
  'security/detect-new-buffer': 'error',
  'security/detect-non-literal-fs-filename': 'error',
  'security/detect-non-literal-regexp': 'error',
  'security/detect-non-literal-require': 'error',
  'security/detect-possible-timing-attacks': 'error',
  'security/detect-pseudoRandomBytes': 'error',
  'security/detect-unsafe-regex': 'error',
}

/** Unicorn rules selected from v60; `no-instanceof-array` is named `no-instanceof-builtins` in v60. */
export const UNICORN_RULES = {
  'unicorn/prefer-node-protocol': 'error',
  'unicorn/no-array-for-each': 'error',
  // TypeScript signatures need an explicit undefined argument or arrow result; other redundant undefined stays banned.
  'unicorn/no-useless-undefined': ['error', { checkArguments: false, checkArrowFunctionBody: false }],
  'unicorn/throw-new-error': 'error',
  'unicorn/prefer-set-has': 'error',
  'unicorn/prefer-array-find': 'error',
  'unicorn/prefer-array-some': 'error',
  'unicorn/prefer-string-slice': 'error',
  'unicorn/prefer-string-replace-all': 'error',
  'unicorn/prefer-string-trim-start-end': 'error',
  'unicorn/prefer-number-properties': 'error',
  'unicorn/no-instanceof-builtins': 'error',
  'unicorn/no-new-array': 'error',
  'unicorn/prefer-global-this': 'error',
  'unicorn/prefer-date-now': 'error',
  'unicorn/prefer-structured-clone': 'error',
  'unicorn/prefer-type-error': 'error',
  'unicorn/require-array-join-separator': 'error',
  'unicorn/no-useless-spread': 'error',
  'unicorn/no-useless-promise-resolve-reject': 'error',
  'unicorn/no-abusive-eslint-disable': 'error',
  'unicorn/prefer-export-from': ['error', { ignoreUsedVariables: true }],
  'unicorn/no-single-promise-in-promise-methods': 'error',
}

/** Source-size budgets catch monolithic functions and files without splitting cohesive units; SonarJS cognitive complexity stays at its plugin default of 15. */
const SOURCE_BUDGET_RULES = {
  complexity: ['error', 15],
  'max-depth': ['error', 4],
  'max-lines': ['error', { max: 300, skipBlankLines: true, skipComments: true }],
  'max-lines-per-function': ['error', { max: 200, skipBlankLines: true, skipComments: true }],
  'max-params': ['error', 5],
  'max-statements': ['error', 30],
  'max-nested-callbacks': ['error', 3],
}

/** Source style rules follow one house style: interfaces for object shapes, T[] arrays, property signatures, and explicit type exports. */
const SOURCE_STYLE_RULES = {
  '@typescript-eslint/array-type': ['error', { default: 'array' }],
  '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
  '@typescript-eslint/consistent-type-exports': 'error',
  '@typescript-eslint/consistent-generic-constructors': 'error',
  '@typescript-eslint/consistent-indexed-object-style': ['error', 'record'],
  '@typescript-eslint/method-signature-style': ['error', 'property'],
  '@typescript-eslint/prefer-for-of': 'error',
  '@typescript-eslint/prefer-includes': 'error',
  '@typescript-eslint/prefer-string-starts-ends-with': 'error',
  'prefer-destructuring': 'error',
  'prefer-template': 'error',
  'no-negated-condition': 'error',
  'no-nested-ternary': 'error',
  'no-unneeded-ternary': 'error',
  'no-else-return': 'error',
  'no-lonely-if': 'error',
  'object-shorthand': 'error',
  'logical-assignment-operators': 'error',
  'no-useless-concat': 'error',
  'no-useless-rename': 'error',
  'no-useless-return': 'error',
  'no-implicit-coercion': 'error',
  '@typescript-eslint/no-inferrable-types': 'error',
  '@typescript-eslint/no-import-type-side-effects': 'error',
}

/**
 * Build the shared ESLint config for one project, resolving plugins from that project's install.
 *
 * @param {string} projectDir Absolute project directory.
 * @param {object} [options] Project-specific files, globals, ignores, test plugins and rules, SonarJS, Unicorn, and overrides.
 * @returns {import('eslint').Linter.Config[]} Flat config blocks.
 */
export function createBaseConfig(projectDir, options = {}) {
  const require = createRequire(path.join(projectDir, 'package.json'))
  const js = require('@eslint/js')
  const tseslint = require('typescript-eslint')
  const jsdocModule = require('eslint-plugin-jsdoc')
  const jsdoc = jsdocModule.default ?? jsdocModule
  const importPlugin = require('eslint-plugin-import')
  const regexpModule = require('eslint-plugin-regexp')
  const regexp = regexpModule.default ?? regexpModule
  const eslintCommentsModule = require('@eslint-community/eslint-plugin-eslint-comments')
  const eslintComments = eslintCommentsModule.default ?? eslintCommentsModule
  const prettier = require('eslint-config-prettier')
  const globals = require('globals')
  const { defineConfig } = require('eslint/config')

  const {
    files = ['**/*.{js,mjs,cjs,ts,mts,cts}'],
    globals: projectGlobals = globals.node,
    ignores = [],
    allowDefaultProject = ['eslint.config.mjs'],
    testFiles,
    testPlugins = {},
    testRules = {},
    sonarjs = false,
    unicorn = false,
    styleIgnores = [],
    unicornIgnores = [],
    overrides = [],
  } = options

  const sonarjsModule = sonarjs ? require('eslint-plugin-sonarjs') : null
  const sonarjsPlugin = sonarjsModule ? (sonarjsModule.default ?? sonarjsModule) : null
  const unicornModule = unicorn ? require('eslint-plugin-unicorn') : null
  const unicornPlugin = unicornModule ? (unicornModule.default ?? unicornModule) : null

  const testConfig = testFiles
    ? [
        {
          files: testFiles,
          plugins: testPlugins,
          languageOptions: {
            globals: { ...projectGlobals, ...globals.vitest },
          },
          rules: {
            // Empty mock bodies are intentional; test preset rules follow.
            '@typescript-eslint/no-empty-function': 'off',
            '@typescript-eslint/no-unsafe-type-assertion': 'error',
            'vitest/no-conditional-expect': 'error',
            'vitest/no-conditional-in-test': 'error',
            'vitest/no-conditional-tests': 'error',
            'vitest/prefer-strict-equal': 'error',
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
        '@typescript-eslint/ban-tslint-comment': 'error',
        '@typescript-eslint/consistent-type-assertions': ['error', { objectLiteralTypeAssertions: 'never' }],
        '@typescript-eslint/no-confusing-non-null-assertion': 'error',
        '@typescript-eslint/no-empty-function': 'error',
        '@typescript-eslint/no-loop-func': 'error',
        '@typescript-eslint/no-restricted-types': [
          'error',
          { types: { object: { message: 'Use a specific shape or Record<string, unknown>.' } } },
        ],
        '@typescript-eslint/no-unused-private-class-members': 'error',
        '@typescript-eslint/no-useless-empty-export': 'error',
        '@typescript-eslint/prefer-enum-initializers': 'error',
        '@typescript-eslint/prefer-nullish-coalescing': 'error',
        '@typescript-eslint/prefer-optional-chain': 'error',
        '@typescript-eslint/prefer-readonly': 'error',
        '@typescript-eslint/require-array-sort-compare': 'error',
        // A default clause owns the remaining union members.
        '@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: true }],
        '@typescript-eslint/strict-void-return': 'error',
        'array-callback-return': 'error',
        'no-alert': 'error',
        'no-multi-assign': 'error',
        'no-new-func': 'error',
        'no-new-wrappers': 'error',
        'no-object-constructor': 'error',
        'no-param-reassign': 'error',
        'no-promise-executor-return': 'error',
        'no-proto': 'error',
        'no-restricted-globals': ['error', 'isNaN', 'isFinite'],
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['@kasakame/*/src/*', '@kasakame/*/dist/*'],
                message: 'Import the package entry point.',
              },
              {
                group: ['@kasakame/constants/source'],
                message: 'Import @kasakame/constants; /source is only for Puya contract programs.',
              },
            ],
          },
        ],
        'no-return-assign': 'error',
        'no-script-url': 'error',
        'no-shadow': 'error',
        'no-template-curly-in-string': 'error',
        'no-unassigned-vars': 'error',
        'no-unmodified-loop-condition': 'error',
        'no-unreachable-loop': 'error',
        'no-useless-assignment': 'error',
        'no-useless-call': 'error',
        'no-warning-comments': 'error',
        'prefer-object-has-own': 'error',
        'prefer-regex-literals': 'error',
        'require-unicode-regexp': 'error',
        'preserve-caught-error': 'error',
        radix: 'error',
        'require-atomic-updates': 'error',
        eqeqeq: 'error',
        '@typescript-eslint/no-non-null-assertion': 'error',
      },
    },
    {
      files,
      plugins: { jsdoc },
      rules: {
        ...jsdoc.configs['flat/recommended-typescript-error'].rules,
        'jsdoc/check-tag-names': ['error', { typed: true, definedTags: ['packageDocumentation'] }],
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
        'import/consistent-type-specifier-style': ['error', 'prefer-top-level'],
        'import/first': 'error',
        'import/no-absolute-path': 'error',
        'import/no-amd': 'error',
        'import/no-commonjs': 'error',
        'import/no-cycle': ['error', { maxDepth: 3, ignoreExternal: true }],
        'import/no-dynamic-require': 'error',
        'import/no-duplicates': 'error',
        'import/no-named-as-default': 'error',
        'import/no-named-as-default-member': 'error',
        'import/no-relative-packages': 'error',
        'import/no-self-import': 'error',
        'import/no-useless-path-segments': ['error', { commonjs: true }],
      },
    },
    {
      // Double assertions bypass the type checker; each exception carries a reason.
      files,
      rules: {
        'no-restricted-syntax': [
          'error',
          {
            selector: 'TSAsExpression > TSAsExpression',
            message: 'Double type assertion. Validate the value or use a type guard.',
          },
          {
            selector: 'CatchClause > BlockStatement[body.length=0]',
            message: 'Empty catch: rethrow, return a typed error, or name the expected error.',
          },
        ],
      },
    },
    {
      files,
      plugins: { regexp },
      rules: regexp.configs.recommended.rules,
    },
    {
      files,
      // Budgets stay off for tests and repo tooling scripts: table-driven cases are intentionally long, and scripts orchestrate CLIs.
      ignores: [...(testFiles ?? []), '**/scripts/**'],
      rules: SOURCE_BUDGET_RULES,
    },
    {
      files,
      // Source and tests follow the house style; contract programs are outside style scope because the compiled program is pinned.
      ignores: styleIgnores,
      plugins: { jsdoc },
      rules: {
        ...SOURCE_STYLE_RULES,
        'jsdoc/require-description': 'error',
      },
    },
    {
      files,
      plugins: { '@eslint-community/eslint-plugin-eslint-comments': eslintComments },
      rules: {
        '@eslint-community/eslint-plugin-eslint-comments/no-duplicate-disable': 'error',
        '@eslint-community/eslint-plugin-eslint-comments/no-unlimited-disable': 'error',
        '@eslint-community/eslint-plugin-eslint-comments/no-unused-enable': 'error',
        '@eslint-community/eslint-plugin-eslint-comments/require-description': 'error',
      },
    },
    ...(sonarjsPlugin
      ? [
          {
            files,
            plugins: { sonarjs: sonarjsPlugin },
            rules: SONAR_RULES,
          },
        ]
      : []),
    ...(unicornPlugin
      ? [
          {
            files,
            ignores: unicornIgnores,
            plugins: { unicorn: unicornPlugin },
            rules: UNICORN_RULES,
          },
        ]
      : []),
    ...testConfig,
    ...overrides,
    prettier,
  ])
}
