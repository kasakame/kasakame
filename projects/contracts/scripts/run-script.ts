/**
 * Run a script entry point, log failures with the script name, and set a non-zero exit code.
 *
 * @param name Script name used in the error line.
 * @param main Async script body.
 * @returns A promise that resolves after the script settles.
 */
export function runScript(name: string, main: () => Promise<void>): Promise<void> {
  return main().catch((error: unknown) => {
    console.error(`${name} failed:`, error)
    process.exitCode = 1
  })
}
