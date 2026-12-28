/**
 * The fixed limits of the browser report ingest, pinned with literal numbers so a changed limit
 * fails here instead of moving the test with it.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { batch, harness, request, violationReport, vitalReport } from '../__tests__/ingest.fixtures'
import type { Harness } from '../__tests__/ingest.fixtures'

const NOW = Date.parse('2026-05-04T12:00:00.000Z')

let current: Harness | undefined

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] })
})

afterEach(async () => {
  await current?.ref.close()
  current = undefined
  jest.useRealTimers()
})

describe('the rating of a web vital', () => {
  // Each row: the vital, then a value at the limit of good, just above it, at the limit of
  // needs_improvement, and just above that.
  it.each([
    ['LCP', 2500, 2501, 4000, 4001],
    ['INP', 200, 201, 500, 501],
    ['CLS', 0.1, 0.11, 0.25, 0.26],
    ['FCP', 1800, 1801, 3000, 3001],
    ['TTFB', 800, 801, 1800, 1801]
  ] as const)(
    'rates %s good at %d, needs_improvement from %d to %d, poor from %d',
    async (name, goodLimit, aboveGood, fairLimit, aboveFair) => {
      current = await harness({ sampleRates: { web_vital: 0 } })
      const { service, tally } = current
      const values = [goodLimit, aboveGood, fairLimit, aboveFair]

      await service.ingest(request(batch(...values.map((value) => vitalReport({ name, value })))))

      expect([
        tally.vitalTotal(name, 'good'),
        tally.vitalTotal(name, 'needs_improvement'),
        tally.vitalTotal(name, 'poor')
      ]).toEqual([1, 2, 1])
    }
  )
})

describe('the length of an endpoint', () => {
  it.each([
    ['256 characters', 256, 'accepted'],
    ['257 characters', 257, 'invalid']
  ] as const)('answers %s with %s', async (_case, length, outcome) => {
    current = await harness({ sampleRates: { contract_violation: 1 } })
    const endpoint = `/${'a'.repeat(length - 1)}`

    const result = await current.service.ingest(request(batch(violationReport({ endpoint }))))

    expect(result.outcome).toBe(outcome)
  })
})
