import { LogicError } from '@algorandfoundation/algokit-utils/types/logic-error'

/**
 * Build a LogicError with an assert message and optional TEAL diagnostics.
 *
 * @param message The logic-eval assert message.
 * @param txId The transaction id.
 * @param options Optional diagnostics.
 * @param options.pc Optional program counter.
 * @param options.traces Optional trace entries.
 * @param options.program Optional TEAL program.
 * @param options.tealLine Optional TEAL line.
 * @returns The LogicError fake.
 */
export function logicError(
  message: string,
  txId = 'TX',
  options: { pc?: number; traces?: Record<string, unknown>[]; program?: string[]; tealLine?: number } = {},
): LogicError {
  return new LogicError(
    { txId, pc: options.pc ?? 1, msg: message, desc: 'desc', traces: options.traces ?? [] },
    options.program ?? ['#pragma'],
    () => options.tealLine ?? 1,
  )
}
