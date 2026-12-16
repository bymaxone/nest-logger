/**
 * Reads the counts over time against one real Loki pinned by digest, with entries stamped at
 * millisecond resolution on the ends of a window and on the edges between its buckets.
 *
 * Each case pins what a double cannot show, in an aligned window and in windows whose start is not a
 * multiple of the step:
 *  - the buckets sum, level by level, to what a count of the whole window returns, at both ends of the
 *    window and at an inner edge, for stamps at `from`, `from + 1 ms`, `to - 1 ms`, an inner edge less
 *    a millisecond and the inner edge itself;
 *  - each entry is in the bucket that starts at or before its stamp, and an entry at `to` and one a
 *    millisecond before `from` are outside both reads.
 *
 * Layer: e2e, tests.
 */
import { Test } from '@nestjs/testing'

import { BymaxLoggerAdminModule, LogQueryService } from '@bymax-one/nest-logger/admin'

import { startLokiContainer, type StartedLoki } from './support/start-loki-container'

import type { TestingModule } from '@nestjs/testing'

const MINUTE = 60_000
const NS_PER_MS = 1_000_000n
// A minute boundary in the past, so a window that starts on it is aligned to every step below.
const BASE = Math.floor((Date.now() - 40 * MINUTE) / MINUTE) * MINUTE

/** Pushes one entry stamped at an epoch millisecond to the store. */
async function push(url: string, service: string, stampMs: number): Promise<void> {
  const response = await fetch(`${url}/loki/api/v1/push`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      streams: [
        {
          stream: { service, level: 'info', deployment: 'e2e' },
          values: [
            [(BigInt(stampMs) * NS_PER_MS).toString(), JSON.stringify({ level: 'info', msg: 'x' })]
          ]
        }
      ]
    })
  })
  if (!response.ok) throw new Error(`push failed: ${response.status}`)
}

/** Waits until the store answers a count of `expected` entries for a service. */
async function readable(service: LogQueryService, name: string, expected: number): Promise<void> {
  const deadline = Date.now() + 30_000
  for (;;) {
    const counts = await service.countByLevel({
      from: BASE - 2 * MINUTE,
      to: BASE + 20 * MINUTE,
      services: [name]
    })
    if (counts.total >= expected) return
    if (Date.now() > deadline) throw new Error('the entries are not readable yet')
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

const WINDOWS: readonly [string, number][] = [
  ['aligned', 0],
  ['one millisecond after an aligned start', 1],
  ['an unaligned start', 33_333],
  ['a start before the minute', -59_999]
]

describe('Counts over time at millisecond resolution (real Loki)', () => {
  let loki: StartedLoki
  let moduleRef: TestingModule
  let service: LogQueryService

  beforeAll(async () => {
    loki = await startLokiContainer()
    moduleRef = await Test.createTestingModule({
      imports: [BymaxLoggerAdminModule.forRoot({ storeUrl: loki.url })]
    }).compile()
    service = moduleRef.get(LogQueryService)
  }, 150_000)

  afterAll(async () => {
    await moduleRef?.close()
    loki?.stop()
  })

  it.each(WINDOWS)(
    'sums the buckets to a count of the whole window in a window with %s',
    async (_label, shift) => {
      const from = BASE + shift
      const to = from + 10 * MINUTE
      const name = `edges${shift < 0 ? 'm' : ''}${Math.abs(shift)}`
      // The first multiple of one minute after `from` is an inner edge of the one-minute buckets.
      const edge = Math.ceil((from + 1) / MINUTE) * MINUTE
      const inside = [from, from + 1, to - 1, edge - 1, edge]
      const outside = [from - 1, to]
      for (const stamp of [...inside, ...outside]) await push(loki.url, name, stamp)
      await readable(service, name, inside.length)

      const whole = await service.countByLevel({ from, to, services: [name] })
      expect(whole.total).toBe(inside.length)

      for (const stepMs of [MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE]) {
        const series = await service.countByLevelOverTime({ from, to, stepMs, services: [name] })
        const sum = series.buckets.reduce((total, bucket) => total + (bucket.counts.info ?? 0), 0)
        const expected = series.buckets.map(
          (_bucket, index) =>
            inside.filter((stamp) => Math.floor((stamp - from) / stepMs) === index).length
        )

        expect(sum).toBe(whole.counts.info)
        expect(series.buckets.map((bucket) => bucket.counts.info ?? 0)).toEqual(expected)
      }
    },
    60_000
  )
})
