import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { vi } from 'vitest'

/** Shared mocks for the fake `AlgorandClient` boundary. */
export const chainMocks = {
  algodStatus: vi.fn<(...args: unknown[]) => unknown>(),
  algodBlock: vi.fn<(...args: unknown[]) => unknown>(),
  indexerHealth: vi.fn<(...args: unknown[]) => unknown>(),
  payment: vi.fn<(...args: unknown[]) => unknown>(),
  getSuggestedParams: vi.fn<(...args: unknown[]) => unknown>(),
  composerAdd: vi.fn<(...args: unknown[]) => unknown>(),
  composerBuild: vi.fn<(...args: unknown[]) => unknown>(),
  composerSend: vi.fn<(...args: unknown[]) => unknown>(),
  setSigner: vi.fn<(...args: unknown[]) => unknown>(),
}

/** Reset the chain mocks to their happy-path values. */
export function resetChainMocks(): void {
  for (const mock of Object.values(chainMocks)) mock.mockReset()
  chainMocks.algodStatus.mockResolvedValue({ lastRound: 5n })
  chainMocks.algodBlock.mockResolvedValue({ block: { header: { timestamp: 1_000n } } })
  chainMocks.indexerHealth.mockResolvedValue({ round: 100n })
  chainMocks.payment.mockResolvedValue({ payment: 'pay-txn' })
  chainMocks.getSuggestedParams.mockResolvedValue({ minFee: 1_000 })
  chainMocks.composerAdd.mockResolvedValue(undefined)
  chainMocks.composerBuild.mockResolvedValue({ transactions: [{ txn: { group: new Uint8Array(32) }, signer: 'signer' }] })
  chainMocks.composerSend.mockResolvedValue({ confirmations: [{ confirmedRound: 99n }], txIds: ['GROUP'] })
  chainMocks.setSigner.mockReturnValue(undefined)
}

/** Overrides for the fake chain; the read paths use `algod` and `indexer` only. */
export interface FakeAlgorandOverrides {
  algod?: Record<string, unknown>
  indexer?: Record<string, unknown>
}

function builder(response: unknown, methods: readonly string[]): unknown {
  const chain: Record<string, unknown> = { do: () => Promise.resolve(response) }
  for (const method of methods) chain[method] = () => chain
  return chain
}

/** Recorded query fields from a fake indexer transaction search. */
export interface TransactionQuery {
  address?: unknown
  addressRole?: string
  applicationID?: bigint
  afterTime?: Date
  minRound?: bigint
  maxRound?: bigint
  limit?: number
  nextToken?: string
}

/** One page returned by a fake indexer transaction search. */
export interface TransactionPage {
  transactions?: unknown[]
  nextToken?: string
}

/** Responder for a fake indexer transaction search. */
export type TransactionSearchResponder = (query: TransactionQuery) => TransactionPage | Promise<TransactionPage>

/**
 * Build a chainable fake `searchForTransactions` query that records each query and delegates the page to a responder.
 *
 * @param responder Returns the page for a recorded query.
 * @param queries Receives each recorded query.
 * @returns A fake search builder.
 */
export function transactionSearch(responder: TransactionSearchResponder, queries: TransactionQuery[]): unknown {
  const query: TransactionQuery = {}
  const search = {
    address: (address: unknown) => {
      query.address = address
      return search
    },
    addressRole: (role: string) => {
      query.addressRole = role
      return search
    },
    applicationID: (appId: bigint) => {
      query.applicationID = appId
      return search
    },
    afterTime: (time: Date) => {
      query.afterTime = time
      return search
    },
    minRound: (round: bigint) => {
      query.minRound = round
      return search
    },
    maxRound: (round: bigint) => {
      query.maxRound = round
      return search
    },
    limit: (limit: number) => {
      query.limit = limit
      return search
    },
    nextToken: (token: string) => {
      query.nextToken = token
      return search
    },
    do: () => {
      const recorded = { ...query }
      queries.push(recorded)
      return Promise.resolve(responder(recorded))
    },
  }
  return search
}

/**
 * The error algod and the indexer return when an application does not exist.
 *
 * @returns The classified not-found error.
 */
export function missingApplication(): Error {
  return Object.assign(new Error('application does not exist'), { status: 404 })
}

/**
 * Build a fake algod application response.
 *
 * @param app Application returned by the call.
 * @returns A fake algod response builder.
 */
export function algodApplication(app: unknown): unknown {
  return { do: () => Promise.resolve(app) }
}

const defaultIndexer: Record<string, unknown> = {
  lookupApplications: () => builder({ application: undefined }, ['includeAll']),
  searchForApplications: () => builder({ applications: [], nextToken: undefined }, ['limit', 'nextToken']),
  searchForApplicationBoxes: () => builder({ boxes: [], nextToken: undefined }, ['limit', 'nextToken']),
  searchForTransactions: () =>
    builder({ transactions: [], nextToken: undefined }, ['applicationID', 'afterTime', 'limit', 'maxRound', 'minRound', 'nextToken']),
  lookupBlock: () => builder({ transactions: [] }, []),
  makeHealthCheck: () => ({ do: () => chainMocks.indexerHealth() }),
}

/**
 * Build a fake `AlgorandClient` with preset happy-path responses.
 *
 * @param overrides Optional algod and indexer method overrides.
 * @returns The fake client.
 */
export function fakeAlgorand(overrides: FakeAlgorandOverrides = {}): AlgorandClient {
  const algod = {
    status: () => ({ do: () => chainMocks.algodStatus() }),
    block: (round: bigint) => ({
      headerOnly: (headerOnly: boolean) => ({ do: () => chainMocks.algodBlock(round, headerOnly) }),
    }),
    getApplicationByID: () => ({ do: () => Promise.reject(new Error('application does not exist')) }),
    ...overrides.algod,
  }
  const indexer = { ...defaultIndexer, ...overrides.indexer }
  const algorand = {
    client: { algod, indexer },
    createTransaction: { payment: (...args: unknown[]) => chainMocks.payment(...args) },
    getSuggestedParams: () => chainMocks.getSuggestedParams(),
    send: {
      newGroup: () => ({
        addAppCallMethodCall: (...args: unknown[]) => chainMocks.composerAdd(...args),
        build: () => chainMocks.composerBuild(),
        send: () => chainMocks.composerSend(),
      }),
    },
    account: { setSigner: (...args: unknown[]) => chainMocks.setSigner(...args) },
  }
  // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unsafe-type-assertion -- partial fake for the SDK boundaries used by unit tests.
  return algorand as unknown as AlgorandClient
}
