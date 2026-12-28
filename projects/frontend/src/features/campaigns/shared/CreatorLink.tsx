import ExternalLink from '../../../components/ExternalLink'
import { explorerAccountUrl } from '../../../lib/explorer'
import { ellipseAddress } from '../../../utils/ellipseAddress'

interface CreatorLinkProps {
  creator: string
  displayName: string | null
}

const CreatorLink = ({ creator, displayName }: CreatorLinkProps) => (
  <ExternalLink className="wrap-break-word text-teal underline" href={explorerAccountUrl(creator)}>
    {displayName ?? ellipseAddress(creator)}
  </ExternalLink>
)

export default CreatorLink
