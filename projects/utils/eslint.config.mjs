import { createBaseConfig, NO_MAGIC_NUMBERS } from '../../eslint.config.base.mjs'

export default createBaseConfig(import.meta.dirname, {
  sonarjs: true,
  overrides: [
    {
      files: ['testing/**/*.ts'],
      rules: {
        '@typescript-eslint/no-magic-numbers': NO_MAGIC_NUMBERS,
      },
    },
  ],
})
