import fs from 'node:fs'
import path from 'node:path'
import { CONTRACT_ARTIFACTS } from './contract-budgets'

/** How many opcodes one app call or one OpUp take adds to the group pool. */
const APP_CALL_BUDGET = 700

/** Baseline file written by `KASAKAME_MEASURE=update`. */
const BASELINE_PATH = path.resolve(__dirname, 'contract-opcodes.json')

interface SimulateResult {
  appBudgetConsumed?: number | bigint
}

interface SimulateResponse {
  txnGroups: { txnResults: SimulateResult[] }[]
}

/** One recorded LocalNet measurement. */
interface Measurement {
  label: string
  budgets: number[]
  total: number
  takes: number
  appCalls: number
  feeMicroAlgos: bigint
}

/** Values captured from a simulated group. */
interface MeasurementMeta {
  takes: number
  appCalls: number
  feeMicroAlgos: bigint
}

interface BaselineEntry {
  budgets: number[]
  total: number
  takes: number
  appCalls: number
  feeMicroAlgos: string
}

type Baseline = Record<string, BaselineEntry>

const measurements = new Map<string, Measurement>()

/**
 * Whether the opt-in LocalNet cost report is enabled.
 *
 * @returns True for `KASAKAME_MEASURE=1` or `KASAKAME_MEASURE=update`.
 */
export function measureEnabled(): boolean {
  return process.env.KASAKAME_MEASURE === '1' || process.env.KASAKAME_MEASURE === 'update'
}

/**
 * Record one simulated group when the report is enabled.
 *
 * @param label Stable scenario label.
 * @param response The simulate response.
 * @param meta Budget shape and fee for the group.
 */
export function recordMeasurement(label: string, response: SimulateResponse, meta: MeasurementMeta): void {
  if (!measureEnabled()) return
  const budgets = response.txnGroups[0]?.txnResults.map((result) => Number(result.appBudgetConsumed ?? 0)) ?? []
  const total = budgets.reduce((sum, value) => sum + value, 0)
  measurements.set(label, { label, budgets, total, ...meta })
}

/**
 * Print the artifact and LocalNet cost tables, compare against the baseline, and fail on a hard regression.
 *
 * @returns The number of recorded measurements.
 * @throws {Error} When a fee, take count, or available opcode pool regresses.
 */
export function printMeasurementReport(): number {
  if (!measureEnabled()) return 0
  const update = process.env.KASAKAME_MEASURE === 'update'
  const baseline = readBaseline()
  const errors: string[] = []
  const warnings: string[] = []

  printArtifacts()
  printMeasurements(baseline, errors, warnings)
  for (const warning of warnings) process.stdout.write(`warning: ${warning}\n`)
  for (const error of errors) process.stdout.write(`error: ${error}\n`)

  if (update) {
    writeBaseline(measurements)
    process.stdout.write(`\nbaseline updated: ${path.relative(process.cwd(), BASELINE_PATH)}\n`)
    return measurements.size
  }
  if (Object.keys(baseline).length === 0) {
    process.stdout.write('\nno baseline yet; run npm run test:measure:update\n')
    return measurements.size
  }
  if (errors.length > 0) {
    throw new Error(`contract measurement regressions:\n${errors.join('\n')}`)
  }
  return measurements.size
}

/**
 * Print the pinned compiled artifacts.
 */
function printArtifacts(): void {
  process.stdout.write('\nContract artifacts\n')
  process.stdout.write('contract       approval  clear  total  pages  app MBR   hash\n')
  for (const [name, artifact] of Object.entries(CONTRACT_ARTIFACTS)) {
    process.stdout.write(
      `${name.padEnd(14)} ${String(artifact.approval).padStart(8)} ${String(artifact.clear).padStart(6)} ${String(artifact.total).padStart(6)} ${String(artifact.extraPages + 1).padStart(6)} ${String(artifact.appMbr).padStart(9)}  ${artifact.programHash.slice(0, 12)}\n`,
    )
  }
}

/**
 * Print the LocalNet measurements and collect deltas.
 *
 * @param baseline The committed baseline.
 * @param errors Hard regressions.
 * @param warnings Opcode or size increases.
 */
function printMeasurements(baseline: Baseline, errors: string[], warnings: string[]): void {
  process.stdout.write('\nLocalNet groups\n')
  process.stdout.write('label                 budgets                         total  takes  fee    baseline  delta\n')
  for (const measurement of measurements.values()) {
    const previous = baseline[measurement.label]
    const delta = previous === undefined ? 'new' : formatDelta(measurement.total - previous.total)
    process.stdout.write(
      `${measurement.label.padEnd(20)} ${JSON.stringify(measurement.budgets).padEnd(30)} ${String(measurement.total).padStart(6)} ${String(measurement.takes).padStart(6)} ${measurement.feeMicroAlgos.toString().padStart(6)}  ${String(previous?.total ?? '-').padStart(8)}  ${delta}\n`,
    )
    compareMeasurement(measurement, previous, errors, warnings)
  }
}

/**
 * Compare one measurement with its baseline.
 *
 * @param measurement The current measurement.
 * @param previous The baseline entry, when present.
 * @param errors Hard regressions.
 * @param warnings Opcode increases.
 */
function compareMeasurement(measurement: Measurement, previous: BaselineEntry | undefined, errors: string[], warnings: string[]): void {
  if (previous !== undefined) {
    if (measurement.takes !== previous.takes) {
      errors.push(`${measurement.label}: takes ${String(previous.takes)} -> ${String(measurement.takes)}`)
    }
    if (measurement.feeMicroAlgos !== BigInt(previous.feeMicroAlgos)) {
      errors.push(`${measurement.label}: fee ${previous.feeMicroAlgos} -> ${measurement.feeMicroAlgos.toString()}`)
    }
    if (measurement.total > previous.total) {
      warnings.push(`${measurement.label}: opcode use ${String(previous.total)} -> ${String(measurement.total)}`)
    }
  }
  if (measurement.appCalls > 0) {
    const available = APP_CALL_BUDGET * (measurement.appCalls + measurement.takes)
    if (measurement.total > available) {
      errors.push(`${measurement.label}: ${String(measurement.total)} ops exceeds the ${String(available)}-op pool`)
    }
  }
}

/**
 * Format a signed delta.
 *
 * @param value The delta.
 * @returns The signed string.
 */
function formatDelta(value: number): string {
  return value > 0 ? `+${String(value)}` : String(value)
}

/**
 * Read the committed baseline, or an empty object when it does not exist yet.
 *
 * @returns The baseline keyed by scenario label.
 */
function readBaseline(): Baseline {
  if (!fs.existsSync(BASELINE_PATH)) return {}
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the committed baseline follows this module's own schema.
  return JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) as Baseline
}

/**
 * Write the current measurements as the new baseline.
 *
 * @param current The measurements keyed by label.
 */
function writeBaseline(current: Map<string, Measurement>): void {
  const baseline: Baseline = {}
  for (const [label, measurement] of current) {
    baseline[label] = {
      budgets: measurement.budgets,
      total: measurement.total,
      takes: measurement.takes,
      appCalls: measurement.appCalls,
      feeMicroAlgos: measurement.feeMicroAlgos.toString(),
    }
  }
  fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`)
}
