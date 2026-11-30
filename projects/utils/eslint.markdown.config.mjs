import js from '@eslint/js'
import markdown from '@eslint/markdown'
import { defineConfig } from 'eslint/config'
import tseslint from 'typescript-eslint'

export default defineConfig([
  ...markdown.configs.processor,
  {
    files: ['**/*.md/**/*.js'],
    extends: [js.configs.recommended],
    rules: {
      // Snippets show fragments; a declared binding often exists only for illustration.
      'no-undef': 'off',
      'no-unused-vars': 'off',
    },
  },
  {
    files: ['**/*.md/**/*.ts'],
    extends: [tseslint.configs.recommended],
    rules: {
      // Snippets show fragments; a declared binding often exists only for illustration.
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },
])
