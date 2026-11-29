import { createBaseConfig } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  sonarjs: true,
  unicorn: true,
  overrides: [
    {
      files: ['src/**/*.ts'],
      rules: {
        '@typescript-eslint/explicit-module-boundary-types': 'error',
        'import/no-extraneous-dependencies': ['error', { devDependencies: false }],
      },
    },
  ],
})
