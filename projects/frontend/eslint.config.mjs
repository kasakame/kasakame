import vitest from '@vitest/eslint-plugin'
import checkFile from 'eslint-plugin-check-file'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import noUnsanitized from 'eslint-plugin-no-unsanitized'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefreshPlugin from 'eslint-plugin-react-refresh'
import tailwindcss from 'eslint-plugin-tailwindcss'
import testingLibrary from 'eslint-plugin-testing-library'
import globals from 'globals'
import { createBaseConfig, NO_MAGIC_NUMBERS } from '../../eslint.config.base.mjs'

const testingLibraryReact = testingLibrary.configs['flat/react']

export default createBaseConfig(import.meta.dirname, {
  files: ['**/*.{js,mjs,cjs,ts,tsx}'],
  allowDefaultProject: ['eslint.config.mjs', 'vitest.config.ts'],
  sonarjs: true,
  unicorn: true,
  testFiles: ['**/*.spec.ts', '**/*.spec.tsx', '**/*.test.ts', '**/*.test.tsx', 'src/test/**/*.ts'],
  testPlugins: { vitest, 'testing-library': testingLibrary },
  testRules: {
    ...vitest.configs.recommended.rules,
    ...testingLibraryReact.rules,
    'vitest/require-mock-type-parameters': 'error',
    'vitest/no-conditional-tests': 'error',
    'vitest/no-conditional-in-test': 'error',
    'vitest/no-conditional-expect': 'error',
    'vitest/prefer-strict-equal': 'error',
    '@typescript-eslint/no-unsafe-type-assertion': 'error',
  },
  overrides: [
    {
      files: ['**/*.{ts,tsx}'],
      settings: { 'import/resolver': { typescript: true } },
    },
    {
      files: ['src/**/*.{ts,tsx}'],
      languageOptions: { globals: { ...globals.browser, ...globals.node } },
    },
    {
      files: ['src/**/*.{ts,tsx}'],
      ignores: ['**/*.spec.ts', '**/*.spec.tsx', '**/*.test.ts', '**/*.test.tsx', 'src/test/**'],
      rules: {
        '@typescript-eslint/no-magic-numbers': NO_MAGIC_NUMBERS,
        '@typescript-eslint/no-unsafe-type-assertion': 'error',
        'import/no-extraneous-dependencies': ['error', { devDependencies: false }],
        'no-console': 'error',
      },
    },
    {
      files: ['src/lib/log.ts'],
      rules: {
        // The frontend logger is the one place that writes to the console.
        'no-console': 'off',
      },
    },
    {
      files: ['src/lib/**/*.{ts,tsx}', 'src/components/**/*.{ts,tsx}', 'src/utils/**/*.{ts,tsx}'],
      rules: {
        'import/no-restricted-paths': [
          'error',
          {
            basePath: import.meta.dirname,
            zones: [{ target: ['./src/lib', './src/components', './src/utils'], from: './src/features' }],
          },
        ],
      },
    },
    {
      files: ['src/features/**/*.{ts,tsx}'],
      rules: {
        'import/no-restricted-paths': [
          'error',
          {
            basePath: import.meta.dirname,
            zones: [
              {
                target: './src/features/account',
                from: ['./src/features/campaigns', './src/features/layout'],
                except: ['./index.ts'],
              },
              {
                target: './src/features/campaigns',
                from: ['./src/features/account', './src/features/layout'],
                except: ['./index.ts'],
              },
              {
                target: './src/features/layout',
                from: ['./src/features/account', './src/features/campaigns'],
                except: ['./index.ts'],
              },
            ],
          },
        ],
      },
    },
    {
      files: ['**/*.{jsx,tsx}'],
      plugins: { react, 'react-hooks': reactHooks, 'react-refresh': reactRefreshPlugin, 'jsx-a11y': jsxA11y },
      settings: { react: { version: 'detect' } },
      rules: {
        ...jsxA11y.flatConfigs.recommended.rules,
        // Toggle rows wrap the visible label in two layout spans.
        'jsx-a11y/label-has-associated-control': ['error', { depth: 3 }],
        ...react.configs.recommended.rules,
        // Classic React 18 hooks rules; this project does not use the React Compiler.
        'react-hooks/rules-of-hooks': 'error',
        'react-hooks/exhaustive-deps': 'error',
        'react/prop-types': 'off',
        'react/react-in-jsx-scope': 'off',
        'react/button-has-type': 'error',
        'react/jsx-fragments': ['error', 'syntax'],
        // Off: the remaining guards are strings, objects, or booleans whose falsy values render nothing; revisit if a numeric guard appears.
        'react/jsx-no-leaked-render': 'off',
        'react/jsx-no-script-url': 'error',
        'react/jsx-max-depth': ['error', { max: 6 }],
        'react/no-array-index-key': 'error',
        'react/no-danger': 'error',
        'react/no-multi-comp': 'error',
        'react/no-namespace': 'error',
        'react/no-unstable-nested-components': 'error',
        'react/self-closing-comp': 'error',
        'react/void-dom-elements-no-children': 'error',
        'react-refresh/only-export-components': ['error', { allowConstantExport: true }],
      },
    },
    {
      files: ['**/*.spec.tsx'],
      rules: {
        // Test files define several small fixture components.
        'react/no-multi-comp': 'off',
      },
    },
    {
      files: ['src/**/*.{ts,tsx}'],
      plugins: { 'no-unsanitized': noUnsanitized },
      rules: {
        'no-unsanitized/method': 'error',
        'no-unsanitized/property': 'error',
      },
    },
    {
      files: ['src/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [{ group: ['@kasakame/sdk/*'], message: 'Import from @kasakame/sdk.' }],
          },
        ],
      },
    },
    {
      files: ['src/**/*.ts', 'src/**/*.tsx'],
      ignores: ['src/**/*.d.ts', 'src/main.tsx'],
      plugins: { 'check-file': checkFile },
      rules: {
        'check-file/filename-naming-convention': [
          'error',
          {
            'src/**/*.tsx': 'PASCAL_CASE',
            'src/**/*.ts': 'CAMEL_CASE',
          },
          { ignoreMiddleExtensions: true },
        ],
        'check-file/folder-naming-convention': ['error', { 'src/**/': 'KEBAB_CASE' }],
      },
    },
    {
      files: ['**/*.tsx'],
      plugins: { tailwindcss },
      settings: { tailwindcss: { cssConfigPath: './src/styles/App.css' } },
      rules: {
        'tailwindcss/classnames-order': 'error',
        'tailwindcss/no-contradicting-classname': 'error',
        'tailwindcss/no-custom-classname': 'error',
        'tailwindcss/enforces-shorthand': 'error',
        'tailwindcss/no-unnecessary-arbitrary-value': 'error',
        'tailwindcss/enforces-canonical-classname': 'error',
        'tailwindcss/enforces-negative-arbitrary-values': 'error',
        'tailwindcss/important-modifier-suffix': 'error',
      },
    },
  ],
})
