import { vi } from 'vitest'

vi.mock('../../generated/CampaignClient.js', async () => (await import('../generated.js')).campaignClientModule)
vi.mock('../../generated/ClaimsVaultClient.js', async () => (await import('../generated.js')).vaultClientModule)
vi.mock('../../generated/RegistryClient.js', async () => (await import('../generated.js')).registryClientModule)
