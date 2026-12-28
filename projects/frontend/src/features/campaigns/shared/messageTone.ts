export type MessageTone = 'alert' | 'status'

/**
 * Map a message tone to its semantic text color class.
 *
 * @param tone Message tone.
 * @returns Tailwind text color class.
 */
export function messageToneClass(tone: MessageTone): string {
  return tone === 'alert' ? 'text-danger' : 'text-muted'
}
