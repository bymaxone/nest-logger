/**
 * The limiter of one process.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { INGEST_LIMITS } from '../ingest.constants'
import { InMemoryIngestLimiter } from './in-memory-limiter'

const spend = (
  limiter: InMemoryIngestLimiter,
  clientKey: string,
  cost: number,
  bucket: 'batches' | 'reports' = 'batches'
): object => limiter.consume({ clientKey, bucket, cost, limit: 3, windowSeconds: 60 })

beforeEach(() => {
  jest.useFakeTimers({ now: 0 })
})

afterEach(() => {
  jest.useRealTimers()
})

describe('InMemoryIngestLimiter', () => {
  it('spends up to the limit, and a refusal spends nothing', () => {
    const limiter = new InMemoryIngestLimiter()

    expect(spend(limiter, 'a', 2)).toEqual({ allowed: true })
    expect(spend(limiter, 'a', 2)).toEqual({ allowed: false, retryAfterSeconds: 60 })
    expect(spend(limiter, 'a', 1)).toEqual({ allowed: true })
  })

  it('keeps each client and each budget apart', () => {
    const limiter = new InMemoryIngestLimiter()
    spend(limiter, 'a', 3)

    expect(spend(limiter, 'b', 3)).toEqual({ allowed: true })
    expect(spend(limiter, 'a', 3, 'reports')).toEqual({ allowed: true })
  })

  it('opens a new window when the old one ends', () => {
    const limiter = new InMemoryIngestLimiter()
    spend(limiter, 'a', 3)
    jest.advanceTimersByTime(59_001)
    expect(spend(limiter, 'a', 1)).toEqual({ allowed: false, retryAfterSeconds: 1 })

    jest.advanceTimersByTime(999)

    expect(spend(limiter, 'a', 3)).toEqual({ allowed: true })
  })

  it('18: forgets the client seen longest ago past 10000 clients', () => {
    expect(INGEST_LIMITS.clientKeys).toBe(10_000)
    const limiter = new InMemoryIngestLimiter()
    spend(limiter, 'first', 3)
    for (let index = 0; index < INGEST_LIMITS.clientKeys * 2; index += 1) {
      spend(limiter, `client-${index}`, 1)
    }

    expect(spend(limiter, 'first', 3)).toEqual({ allowed: true })
  })

  it('18: holds two budgets for each of 10000 clients', () => {
    const limiter = new InMemoryIngestLimiter()
    spend(limiter, 'first', 3)
    for (let index = 1; index < INGEST_LIMITS.clientKeys * 2; index += 1) {
      spend(limiter, `client-${index}`, 1)
    }

    expect(spend(limiter, 'first', 1)).toMatchObject({ allowed: false })
  })
})
