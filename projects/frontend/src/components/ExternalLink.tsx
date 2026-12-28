import type { ReactNode } from 'react'

interface ExternalLinkProps {
  className: string
  href: string
  children: ReactNode
}

const ExternalLink = ({ className, href, children }: ExternalLinkProps) => (
  <a className={className} href={href} target="_blank" rel="noreferrer">
    {children} <span className="sr-only">(opens in a new tab)</span>
  </a>
)

export default ExternalLink
