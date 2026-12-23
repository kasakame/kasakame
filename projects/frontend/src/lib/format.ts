import { MICRO_ALGOS_PER_ALGO, SECONDS_PER_DAY } from '@kasakame/constants'

// ALGO decimals, time units, and zero-padded field width.
const ALGO_DECIMALS = 6
const MILLIS_PER_SECOND = 1000
const SECONDS_PER_HOUR = 3_600
const MINUTES_PER_HOUR = 60
const TWO_DIGITS = 2

/**
 * Formatting helpers for amounts and deadlines: on-chain values are microAlgos (`bigint`), deadlines UNIX seconds (`bigint`).
 */

/**
 * Convert a microAlgo amount (bigint or number) to a display-ready ALGO string, e.g. `"12.5"`.
 *
 * @param microAlgos Amount in microAlgos.
 * @returns Display-ready ALGO string.
 */
export function formatAlgo(microAlgos: bigint | number): string {
  const micro = BigInt(microAlgos)
  const whole = micro / MICRO_ALGOS_PER_ALGO
  const fraction = micro % MICRO_ALGOS_PER_ALGO
  const wholeStr = whole.toLocaleString()
  if (fraction === 0n) return wholeStr
  return `${wholeStr}.${fraction.toString().padStart(ALGO_DECIMALS, '0').replace(/0+$/u, '')}`
}

/**
 * Parse an ALGO amount entered by a user into microAlgos (bigint). Throws on invalid input.
 *
 * @param value User-entered ALGO amount.
 * @returns Equivalent amount in microAlgos.
 */
export function parseAlgoToMicroAlgos(value: string): bigint {
  const trimmed = value.trim()
  // MicroAlgos are the smallest unit: more than six decimals cannot be represented exactly.
  if (!/^\d+(?:\.\d{1,6})?$/u.test(trimmed)) {
    throw new Error('Invalid ALGO amount')
  }
  const [whole = '', fraction = ''] = trimmed.split('.')
  const wholeMicro = BigInt(whole) * MICRO_ALGOS_PER_ALGO
  const fractionMicro = BigInt(`${fraction}000000`.slice(0, ALGO_DECIMALS))
  return wholeMicro + fractionMicro
}

/**
 * Format a UNIX-seconds deadline (bigint) as a local date string.
 *
 * @param deadlineSeconds Deadline as a UNIX timestamp (seconds).
 * @returns Local date/time string.
 */
export function formatDeadline(deadlineSeconds: bigint): string {
  return new Date(Number(deadlineSeconds) * MILLIS_PER_SECOND).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

/**
 * Format a UNIX-seconds timestamp as a local `datetime-local` input value, e.g. `"2026-11-16T14:32"`.
 *
 * @param seconds UNIX timestamp in seconds.
 * @returns Local date and time with minute precision.
 */
export function toDateTimeLocal(seconds: bigint): string {
  const date = new Date(Number(seconds) * MILLIS_PER_SECOND)
  const pad = (value: number) => String(value).padStart(TWO_DIGITS, '0')
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Format a positive duration in seconds as whole days when exact, otherwise countdown-style.
 *
 * @param durationSeconds Duration in seconds.
 * @returns Human-readable duration.
 */
export function formatDuration(durationSeconds: bigint): string {
  const daySeconds = BigInt(SECONDS_PER_DAY)
  if (durationSeconds % daySeconds === 0n) {
    const days = durationSeconds / daySeconds
    return `${days.toString()} ${days === 1n ? 'day' : 'days'}`
  }
  return formatCountdown(durationSeconds, 0n)
}

/**
 * Human-readable countdown to a UNIX-seconds deadline, e.g. `"2d 3h"` or `"closed"`.
 *
 * @param deadlineSeconds Deadline as a UNIX timestamp (seconds).
 * @param nowSeconds Current UNIX timestamp (seconds).
 * @returns Countdown string.
 */
export function formatCountdown(deadlineSeconds: bigint, nowSeconds: bigint): string {
  const diff = Number(deadlineSeconds - nowSeconds)
  if (diff <= 0) return 'closed'

  const days = Math.floor(diff / SECONDS_PER_DAY)
  const hours = Math.floor((diff % SECONDS_PER_DAY) / SECONDS_PER_HOUR)
  const minutes = Math.floor((diff % SECONDS_PER_HOUR) / MINUTES_PER_HOUR)

  if (days > 0) return `${String(days)}d ${String(hours)}h`
  if (hours > 0) return `${String(hours)}h ${String(minutes)}m`
  return `${String(minutes)}m`
}
