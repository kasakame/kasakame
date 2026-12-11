import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchChainTimestamp, fetchSpendableBalance } from '../../../lib/algorand'
import { toDateTimeLocal } from '../../../lib/format'
import { appIdFromEnv } from '../../../utils/network/getAlgoClientConfigs'
import { parseDeadline, validateCreate } from './validation'

vi.mock('../../../lib/algorand', () => ({
  fetchChainTimestamp: vi.fn<typeof fetchChainTimestamp>(),
  fetchSpendableBalance: vi.fn<typeof fetchSpendableBalance>(),
}))

vi.mock('../../../utils/network/getAlgoClientConfigs', () => ({
  appIdFromEnv: vi.fn<typeof appIdFromEnv>(),
}))

const fetchChainTimestampMock = vi.mocked(fetchChainTimestamp)
const fetchSpendableBalanceMock = vi.mocked(fetchSpendableBalance)
const appIdFromEnvMock = vi.mocked(appIdFromEnv)

const CHAIN_NOW = 1_000_000_020n
const DEADLINE = toDateTimeLocal(CHAIN_NOW + 2_592_000n)

function input(overrides: Partial<Parameters<typeof validateCreate>[0]> = {}): Parameters<typeof validateCreate>[0] {
  return { title: 'Title', description: 'Story', goal: '10', deadline: DEADLINE, address: 'ADDRESS', ...overrides }
}

beforeEach(() => {
  vi.clearAllMocks()
  appIdFromEnvMock.mockReturnValue(1n)
  fetchSpendableBalanceMock.mockResolvedValue(1_000_000_000n)
  fetchChainTimestampMock.mockResolvedValue(CHAIN_NOW)
})

describe('validateCreate', () => {
  it('returns the goal and deadline for valid input', async () => {
    const chosenDeadline = parseDeadline(DEADLINE)
    await expect(validateCreate(input())).resolves.toStrictEqual({ goalMicroAlgos: 10_000_000n, chosenDeadline })
  })

  it('requires a deadline', async () => {
    await expect(validateCreate(input({ deadline: '' }))).resolves.toStrictEqual({ message: 'Choose an end date and time.' })
  })
})
