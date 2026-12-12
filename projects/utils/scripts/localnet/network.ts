/**
 * Whether `ALGOD_SERVER` points at LocalNet: unset or empty, or a localhost/127.0.0.1 hostname.
 *
 * @param server The configured algod server URL.
 * @returns True for LocalNet.
 */
export function isLocalNetServer(server: string | undefined): boolean {
  if (server === undefined || server === '') return true
  try {
    const { hostname } = new URL(server.includes('://') ? server : `http://${server}`)
    return hostname === 'localhost' || hostname === '127.0.0.1'
  } catch {
    return false
  }
}
