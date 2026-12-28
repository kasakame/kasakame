import { useWallet } from '@txnlab/use-wallet-react'
import { useEffect, useState } from 'react'
import { algorand } from '../lib/algorand'
import { explorerAccountUrl } from '../lib/explorer'
import { formatAlgo } from '../lib/format'
import { logError } from '../lib/log'
import { ellipseAddress } from '../utils/ellipseAddress'
import { getAlgoNetworkFromViteEnvironment } from '../utils/network/getAlgoClientConfigs'
import ExternalLink from './ExternalLink'

const Account = () => {
  const { activeAddress } = useWallet()
  const [balanceMicroAlgos, setBalanceMicroAlgos] = useState<bigint | null>(null)
  const networkName = getAlgoNetworkFromViteEnvironment()

  useEffect(() => {
    if (!activeAddress) {
      setBalanceMicroAlgos(null)
      return
    }
    let cancelled = false
    algorand.account
      .getInformation(activeAddress)
      .then((info) => {
        if (!cancelled) setBalanceMicroAlgos(info.balance.microAlgo)
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          logError('account-balance', error)
          setBalanceMicroAlgos(null)
        }
      })
    return () => {
      cancelled = true
    }
  }, [activeAddress])

  return (
    <div>
      <ExternalLink className="text-xl" href={explorerAccountUrl(activeAddress ?? '')}>
        Address: {ellipseAddress(activeAddress)}
      </ExternalLink>
      <div className="text-xl">Network: {networkName}</div>
      {balanceMicroAlgos !== null && <div className="text-xl">Balance: {formatAlgo(balanceMicroAlgos)} ALGO</div>}
    </div>
  )
}

export default Account
