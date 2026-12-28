import { explorerAccountUrl } from '../../../lib/explorer'
import { ellipseAddress } from '../../../utils/ellipseAddress'

interface CreatorLinkProps {
  creator: string
  displayName: string | null
}

const CreatorLink = ({ creator, displayName }: CreatorLinkProps) => (
  <a className="wrap-break-word text-teal underline" href={explorerAccountUrl(creator)} target="_blank" rel="noreferrer">
    {displayName ?? ellipseAddress(creator)}
  </a>
)

export default CreatorLink
