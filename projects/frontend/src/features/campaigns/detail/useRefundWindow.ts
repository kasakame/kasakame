import { useCallback, useRef, useState } from 'react'
import { logReadError } from '../../../lib/log'
import type { WindowInfo, WindowState } from './refundWindow'
import { nextWindowState, readWindowInfo } from './refundWindow'

interface RefundWindowHandle {
  info: WindowInfo | null
  error: boolean
  load: () => Promise<void>
  refresh: () => Promise<void>
  reset: () => void
}

/**
 * Load and refresh one campaign's refund window while dropping superseded reads.
 *
 * @param appId Campaign application id.
 * @returns Window state and request helpers.
 */
export function useRefundWindow(appId: bigint): RefundWindowHandle {
  const [state, setState] = useState<WindowState>({ info: null, error: false })
  const latest = useRef(0)

  const read = useCallback(
    async (refresh: boolean): Promise<void> => {
      const request = ++latest.current
      const result = await readWindowInfo(appId)
      if (request !== latest.current) return
      setState((current) => nextWindowState(current, result))
      if (result.error) logReadError(refresh ? 'detail-window-refresh' : result.action, result.failure, appId)
    },
    [appId],
  )

  const load = useCallback(() => read(false), [read])
  const refresh = useCallback(() => read(true), [read])
  const reset = useCallback(() => {
    latest.current += 1
    setState({ info: null, error: false })
  }, [])

  return { info: state.info, error: state.error, load, refresh, reset }
}
