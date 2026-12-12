/**
 * App environment merged from both sources, read live at call time: module scope would freeze test stubs, `import.meta.env` only exists under Vite, and `process.env` covers node scripts.
 *
 * @returns The merged environment.
 */
export function appEnv(): Record<string, string | undefined> {
  // Browser-only builds have no process object; vitest always runs under node.
  /* v8 ignore next */
  return {
    ...(typeof process === 'undefined' ? {} : process.env),
    ...import.meta.env,
  }
}
