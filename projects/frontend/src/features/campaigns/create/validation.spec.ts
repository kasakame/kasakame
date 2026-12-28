import { MAX_CAMPAIGN_DURATION_SECONDS, MAX_CAMPAIGN_LEAD_SECONDS, MIN_CAMPAIGN_DURATION_SECONDS } from '@kasakame/constants'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchChainTimestamp, fetchSpendableBalance } from '../../../lib/algorand'
import { toDateTimeLocal } from '../../../lib/format'
import { appIdFromEnv } from '../../../utils/network/getAlgoClientConfigs'
import { CONFIRMATION_BUFFER_SECONDS, parseDeadline, validateCreate } from './validation'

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
const DAY_SECONDS = 86_400n
const DEADLINE = toDateTimeLocal(CHAIN_NOW + 30n * DAY_SECONDS)
const STARTS_AT_SECONDS = CHAIN_NOW + 5n * DAY_SECONDS
const STARTS_AT = toDateTimeLocal(STARTS_AT_SECONDS)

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

  it('requires a title, description, goal, and deadline', async () => {
    await expect(validateCreate(input({ title: '  ' }))).resolves.toStrictEqual({
      message: 'Title is required.',
      field: 'title',
    })
    await expect(validateCreate(input({ description: '  ' }))).resolves.toStrictEqual({
      message: 'Description is required.',
      field: 'description',
    })
    await expect(validateCreate(input({ goal: '  ' }))).resolves.toStrictEqual({
      message: 'Goal is required.',
      field: 'goal',
    })
    await expect(validateCreate(input({ deadline: '' }))).resolves.toStrictEqual({
      message: 'Choose an end date and time.',
      field: 'deadline',
    })
    await expect(validateCreate(input({ deadline: 'not-a-date' }))).resolves.toStrictEqual({
      message: 'Choose an end date and time.',
      field: 'deadline',
    })
  })

  it('forwards a scheduled start and funding cap when provided', async () => {
    const deadline = toDateTimeLocal(STARTS_AT_SECONDS + 30n * DAY_SECONDS)
    await expect(validateCreate(input({ startsAt: STARTS_AT, hardCap: '15', deadline }))).resolves.toStrictEqual({
      goalMicroAlgos: 10_000_000n,
      chosenDeadline: parseDeadline(deadline),
      startsAtSeconds: STARTS_AT_SECONDS,
      hardCapMicroAlgos: 15_000_000n,
    })
  })

  it('treats blank optional fields as immediate launch and uncapped funding', async () => {
    await expect(validateCreate(input({ startsAt: '   ', hardCap: '   ' }))).resolves.toStrictEqual({
      goalMicroAlgos: 10_000_000n,
      chosenDeadline: parseDeadline(DEADLINE),
    })
  })

  it('accepts a funding cap equal to the goal', async () => {
    await expect(validateCreate(input({ hardCap: '10' }))).resolves.toStrictEqual({
      goalMicroAlgos: 10_000_000n,
      chosenDeadline: parseDeadline(DEADLINE),
      hardCapMicroAlgos: 10_000_000n,
    })
  })

  it('rejects an invalid start time', async () => {
    await expect(validateCreate(input({ startsAt: 'not-a-date' }))).resolves.toStrictEqual({
      message: 'Enter a valid start date and time.',
      field: 'startsAt',
    })
  })

  it('rejects a start time inside the confirmation buffer', async () => {
    const tooSoon = [toDateTimeLocal(CHAIN_NOW - 60n), toDateTimeLocal(CHAIN_NOW), toDateTimeLocal(CHAIN_NOW + 60n), toDateTimeLocal(0n)]
    for (const startsAt of tooSoon) {
      await expect(validateCreate(input({ startsAt }))).resolves.toStrictEqual({
        message: 'Start date must be at least 5 minutes from now.',
        field: 'startsAt',
      })
    }
  })

  it('accepts a scheduled start at the confirmation buffer minimum', async () => {
    const startsAtSeconds = CHAIN_NOW + BigInt(CONFIRMATION_BUFFER_SECONDS)
    const deadlineSeconds = startsAtSeconds + BigInt(MIN_CAMPAIGN_DURATION_SECONDS)
    await expect(
      validateCreate(input({ startsAt: toDateTimeLocal(startsAtSeconds), deadline: toDateTimeLocal(deadlineSeconds) })),
    ).resolves.toStrictEqual({
      goalMicroAlgos: 10_000_000n,
      chosenDeadline: deadlineSeconds,
      startsAtSeconds,
    })
  })

  it('rejects a start time beyond the 90-day lead', async () => {
    const tooFar = CHAIN_NOW + BigInt(MAX_CAMPAIGN_LEAD_SECONDS) + 60n
    await expect(validateCreate(input({ startsAt: toDateTimeLocal(tooFar) }))).resolves.toStrictEqual({
      message: 'Start date must be 90 days or less from now.',
      field: 'startsAt',
    })
  })

  it('accepts a scheduled start at the 90-day lead and its earliest deadline', async () => {
    const startsAtSeconds = CHAIN_NOW + BigInt(MAX_CAMPAIGN_LEAD_SECONDS)
    const deadlineSeconds = startsAtSeconds + BigInt(MIN_CAMPAIGN_DURATION_SECONDS)
    await expect(
      validateCreate(input({ startsAt: toDateTimeLocal(startsAtSeconds), deadline: toDateTimeLocal(deadlineSeconds) })),
    ).resolves.toStrictEqual({
      goalMicroAlgos: 10_000_000n,
      chosenDeadline: deadlineSeconds,
      startsAtSeconds,
    })
  })

  it('rejects an invalid funding cap', async () => {
    await expect(validateCreate(input({ hardCap: '1.1234567' }))).resolves.toStrictEqual({
      message: 'Enter a valid Max Goal in ALGO with up to 6 decimals.',
      field: 'hardCap',
    })
  })

  it('rejects a funding cap below the goal', async () => {
    await expect(validateCreate(input({ hardCap: '9.999999' }))).resolves.toStrictEqual({
      message: 'Max Goal must be at least the goal.',
      field: 'hardCap',
    })
  })

  it('rejects an explicit zero funding cap', async () => {
    await expect(validateCreate(input({ hardCap: '0' }))).resolves.toStrictEqual({
      message: 'Max Goal must be at least the goal.',
      field: 'hardCap',
    })
  })

  it('rejects a funding cap above the protocol maximum', async () => {
    await expect(validateCreate(input({ hardCap: '10000000001' }))).resolves.toStrictEqual({
      message: 'Max Goal must be 10 billion ALGO or less.',
      field: 'hardCap',
    })
  })

  it('checks deadlines against the scheduled start', async () => {
    const earliest = STARTS_AT_SECONDS + BigInt(MIN_CAMPAIGN_DURATION_SECONDS)
    await expect(validateCreate(input({ startsAt: STARTS_AT, deadline: toDateTimeLocal(earliest) }))).resolves.toStrictEqual({
      goalMicroAlgos: 10_000_000n,
      chosenDeadline: earliest,
      startsAtSeconds: STARTS_AT_SECONDS,
    })
    await expect(validateCreate(input({ startsAt: STARTS_AT, deadline: toDateTimeLocal(earliest - 60n) }))).resolves.toStrictEqual({
      message: 'End date must be at least 1 day after the campaign starts.',
      field: 'deadline',
    })

    const latest = STARTS_AT_SECONDS + BigInt(MAX_CAMPAIGN_DURATION_SECONDS)
    await expect(validateCreate(input({ startsAt: STARTS_AT, deadline: toDateTimeLocal(latest) }))).resolves.toStrictEqual({
      goalMicroAlgos: 10_000_000n,
      chosenDeadline: latest,
      startsAtSeconds: STARTS_AT_SECONDS,
    })
    await expect(validateCreate(input({ startsAt: STARTS_AT, deadline: toDateTimeLocal(latest + 60n) }))).resolves.toStrictEqual({
      message: 'End date must be 180 days or less after the campaign starts.',
      field: 'deadline',
    })
  })

  it('keeps the confirmation buffer for an immediate launch deadline', async () => {
    const earliest = CHAIN_NOW + BigInt(MIN_CAMPAIGN_DURATION_SECONDS) + BigInt(CONFIRMATION_BUFFER_SECONDS)
    await expect(validateCreate(input({ deadline: toDateTimeLocal(earliest - 60n) }))).resolves.toStrictEqual({
      message: 'End date must be at least 1 day after the campaign starts.',
      field: 'deadline',
    })
    await expect(validateCreate(input({ deadline: toDateTimeLocal(earliest) }))).resolves.toStrictEqual({
      goalMicroAlgos: 10_000_000n,
      chosenDeadline: earliest,
    })
  })
})
