/**
 * Writes through `LokiDestination` and reads the counts over time and by event through
 * `LogQueryService`, against one real Loki pinned by digest.
 *
 * Each case pins what a double cannot show:
 *  - the buckets of a range query sum, level by level, to what a count of the whole window returns;
 *  - an entry on the first instant of a bucket is in that bucket, and the one a millisecond before it
 *    is in the one before;
 *  - an entry at `to` is outside the window;
 *  - the event name the logger writes is returned on entries, absent when a line has none, and counted
 *    by name with what the grammar leaves out reported apart;
 *  - the tenant filter narrows every one of these reads.
 *
 * Layer: e2e, tests.
 */
import { Test } from '@nestjs/testing'

import {
  BymaxLoggerAdminModule,
  LogEventNamesNotEnabledException,
  LogQueryService
} from '@bymax-one/nest-logger/admin'
import { LokiDestination } from '@bymax-one/nest-logger/loki'

import { startLokiContainer, type StartedLoki } from './support/start-loki-container'

import type { LogLevelSeries } from '@bymax-one/nest-logger/admin'
import type { TestingModule } from '@nestjs/testing'

const SERVICE = 'e2e-series'
const MINUTE = 60_000

/** Calls `check` until it stops throwing, for as long as the store needs to make a write readable. */
async function eventually<T>(check: () => Promise<T>, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      return await check()
    } catch (error) {
      if (Date.now() > deadline) throw error
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
}

/** One serialized line the way the logger writes it. */
function line(fields: Record<string, unknown>): string {
  return `${JSON.stringify(fields)}\n`
}

/** The per-level sum of every bucket of a series. */
function summed(series: LogLevelSeries): Record<string, number> {
  const total: Record<string, number> = {}
  for (const bucket of series.buckets) {
    for (const [level, count] of Object.entries(bucket.counts)) {
      total[level] = (total[level] ?? 0) + count
    }
  }
  return total
}

describe('Count over time and by event (real Loki)', () => {
  let loki: StartedLoki
  let moduleRef: TestingModule
  let silent: TestingModule
  let service: LogQueryService
  // A minute boundary in the past, so every bucket edge below is a whole minute.
  const from = Math.floor((Date.now() - 30 * MINUTE) / MINUTE) * MINUTE
  const to = from + 10 * MINUTE

  beforeAll(async () => {
    loki = await startLokiContainer()
    const destination = new LokiDestination({
      url: loki.url,
      labels: { service: SERVICE, deployment: 'e2e' },
      batchSize: 1000,
      flushIntervalMs: 60_000
    })
    const write = (offsetMs: number, fields: Record<string, unknown>): void => {
      destination.write(
        line({ time: new Date(from + offsetMs).toISOString(), msg: `at ${offsetMs}`, ...fields })
      )
    }
    write(30_000, { level: 'info', 'event.name': 'payment.failed', tenantId: 'a' })
    write(MINUTE - 1, { level: 'error', 'event.name': 'order.created', tenantId: 'b' })
    write(MINUTE, { level: 'info', 'event.name': 'payment.failed', tenantId: 'a' })
    write(2 * MINUTE, { level: 'error', 'event.name': 'Not A Name', tenantId: 'a' })
    write(3 * MINUTE, { level: 'warn' })
    write(10 * MINUTE - 1, { level: 'warn', tenantId: 'a' })
    // The window is half-open: an entry at `to` is outside it.
    write(10 * MINUTE, { level: 'error', 'event.name': 'late.event' })
    await destination.onShutdown()

    moduleRef = await Test.createTestingModule({
      imports: [BymaxLoggerAdminModule.forRoot({ storeUrl: loki.url })]
    }).compile()
    service = moduleRef.get(LogQueryService)
    silent = await Test.createTestingModule({
      imports: [BymaxLoggerAdminModule.forRoot({ storeUrl: loki.url, eventNameField: false })]
    }).compile()
    await eventually(async () => {
      const counts = await service.countByLevel({ from, to })
      if (counts.total < 6) throw new Error('not all entries are readable yet')
    })
  }, 150_000)

  afterAll(async () => {
    await moduleRef?.close()
    await silent?.close()
    loki?.stop()
  })

  it('puts an entry on the first instant of a bucket in it, and the one before in the bucket before', async () => {
    const series = await service.countByLevelOverTime({ from, to, stepMs: MINUTE })

    expect(series.stepMs).toBe(MINUTE)
    expect(series.buckets).toHaveLength(10)
    expect(series.buckets.map((bucket) => bucket.start)).toEqual(
      Array.from({ length: 10 }, (_, index) => from + index * MINUTE)
    )
    expect(series.buckets[0]?.counts).toEqual({ error: 1, info: 1, warn: 0 })
    expect(series.buckets[1]?.counts).toEqual({ error: 0, info: 1, warn: 0 })
    expect(series.buckets[2]?.counts).toEqual({ error: 1, info: 0, warn: 0 })
    expect(series.buckets[3]?.counts).toEqual({ error: 0, info: 0, warn: 1 })
    expect(series.buckets[9]?.counts).toEqual({ error: 0, info: 0, warn: 1 })
    expect(series.unindexed).toBe(0)
    expect(series.isComplete).toBe(true)
  })

  it.each([MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE])(
    'sums the buckets of %i ms to what a count of the whole window returns',
    async (stepMs) => {
      const series = await service.countByLevelOverTime({ from, to, stepMs })
      const whole = await service.countByLevel({ from, to })

      expect(summed(series)).toEqual(whole.counts)
      expect(whole.total).toBe(6)
      expect(series.unindexed).toBe(whole.unindexed)
    }
  )

  it('narrows a count over time to one tenant', async () => {
    const series = await service.countByLevelOverTime({
      from,
      to,
      stepMs: 5 * MINUTE,
      tenantId: 'b'
    })

    expect(summed(series)).toEqual({ error: 1 })
    expect(series.buckets[0]?.counts).toEqual({ error: 1 })
    expect(series.buckets[1]?.counts).toEqual({ error: 0 })
  })

  it('returns the event name on entries and none where the line has none', async () => {
    const { entries } = await service.queryEntries({ from, to })

    const events = Object.fromEntries(entries.map((entry) => [entry.msg, entry.event]))
    expect(events).toEqual({
      [`at ${30_000}`]: 'payment.failed',
      [`at ${MINUTE - 1}`]: 'order.created',
      [`at ${MINUTE}`]: 'payment.failed',
      [`at ${2 * MINUTE}`]: undefined,
      [`at ${3 * MINUTE}`]: undefined,
      [`at ${10 * MINUTE - 1}`]: undefined
    })
    expect(entries.every((entry) => !('event' in entry) || typeof entry.event === 'string')).toBe(
      true
    )
  })

  it('counts the names, with the rest and the dropped worked out', async () => {
    expect(await service.countByEvent({ from, to })).toEqual({
      events: [
        { event: 'payment.failed', count: 2 },
        { event: 'order.created', count: 1 }
      ],
      total: 3,
      others: 0,
      dropped: 1,
      isComplete: true
    })
    expect(await service.countByEvent({ from, to, limit: 1 })).toMatchObject({
      events: [{ event: 'payment.failed', count: 2 }],
      total: 3,
      others: 1,
      dropped: 1
    })
  })

  it('narrows a count by event to one tenant', async () => {
    expect(await service.countByEvent({ from, to, tenantId: 'a' })).toMatchObject({
      events: [{ event: 'payment.failed', count: 2 }],
      total: 2,
      others: 0,
      dropped: 1
    })
  })

  it('reads no event name, and refuses to count them, when the surface has none', async () => {
    const reader = silent.get(LogQueryService)

    const { entries } = await reader.queryEntries({ from, to })

    expect(entries.some((entry) => 'event' in entry)).toBe(false)
    await expect(reader.countByEvent({ from, to })).rejects.toBeInstanceOf(
      LogEventNamesNotEnabledException
    )
  })
})
