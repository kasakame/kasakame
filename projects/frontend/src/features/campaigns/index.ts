import { lazy } from 'react'

// Browse stays eager; the other views load on first navigation so Home's initial chunk stays small.
export { DEFAULT_BROWSE_FILTERS, parseBrowseFilters, serializeBrowseFilters } from './browse/browseFilters'
export type { BrowseFilters } from './browse/browseFilters'
export { default as CampaignList } from './browse/CampaignList'
export const CreateCampaignForm = lazy(() => import('./create/CreateCampaignForm'))
export const CampaignDetail = lazy(() => import('./detail/CampaignDetail'))
export const MyPledges = lazy(() => import('./pledges/MyPledges'))
