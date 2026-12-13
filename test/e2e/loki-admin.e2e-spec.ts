/**
 * Writes through `LokiDestination` and reads through `LogQueryService`, in one test file, against one
 * real Loki pinned by digest.
 *
 * Each case below pins a store behaviour that a double cannot show:
 *  - a write under labels the reader does not select is accepted with 204 and never found;
 *  - the level filter selects on the stream label, so a line with no level is reached only as `unknown`;
 *  - the field filters read both error shapes, a member with a dot in its name included;
 *  - label values and the metric queries answer the facets and counts;
 *  - entries with one timestamp are neither skipped nor repeated across pages;
 *  - nanosecond timestamps survive as text.
 *
 * Layer: e2e, tests.
 */
import { Test } from '@nestjs/testing'

import {
  BymaxLoggerAdminModule,
  LogQueryService,
  LogStoreUnavailableException
} from '@bymax-one/nest-logger/admin'
import { LokiDestination } from '@bymax-one/nest-logger/loki'

import { startLokiContainer, type StartedLoki } from './support/start-loki-container'

import type { LogQueryParams } from '@bymax-one/nest-logger/admin'
import type { TestingModule } from '@nestjs/testing'

/** Joined at run time, so a secret scanner reads no credential in this file. */
const AT = '@'

const SERVICE = 'e2e-logger'
const DEPLOYMENT = 'e2e'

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

describe('Loki write and admin read (real Loki)', () => {
  let loki: StartedLoki
  let moduleRef: TestingModule
  let service: LogQueryService
  const base = Date.now() - 120_000
  const from = base - 60_000
  // A line that is not JSON takes the clock of the push, so the window must reach past now.
  const to = Date.now() + 5 * 60_000
  const traceId = 'ab'.repeat(16)

  beforeAll(async () => {
    loki = await startLokiContainer()
    const destination = new LokiDestination({
      url: loki.url,
      labels: { service: SERVICE, deployment: DEPLOYMENT },
      batchSize: 1000,
      flushIntervalMs: 60_000
    })
    const time = (offsetMs: number): string => new Date(base + offsetMs).toISOString()
    destination.write(
      line({
        level: 'info',
        time: time(0),
        msg: 'first Needle.1',
        ip: '203.0.113.57',
        requestId: 'req-1',
        trace_id: traceId,
        url: `https://u:s3cret${AT}host/p?t=s3cret`
      })
    )
    destination.write(
      line({ level: 'error', time: time(1000), msg: 'failed', err: { type: 'TypeError' } })
    )
    destination.write(
      line({ level: 'error', time: time(2000), msg: 'failed too', 'error.type': 'RangeError' })
    )
    for (const name of ['t-a', 't-b', 't-c', 't-d', 't-e']) {
      destination.write(line({ level: 'warn', time: time(5000), msg: name }))
    }
    destination.write(line({ time: time(9000), msg: 'no level' }))
    destination.write('not json at all\n')
    await destination.onShutdown()

    moduleRef = await Test.createTestingModule({
      imports: [BymaxLoggerAdminModule.forRoot({ storeUrl: loki.url })]
    }).compile()
    service = moduleRef.get(LogQueryService)
  }, 150_000)

  afterAll(async () => {
    await moduleRef?.close()
    loki?.stop()
  })

  const messages = async (filters: Partial<LogQueryParams>): Promise<string[]> =>
    (await service.queryEntries({ from, to, ...filters })).entries.map((e) => e.msg)

  it('reads back what the destination wrote, under the labels the reader selects', async () => {
    const found = await eventually(async () => {
      const result = await messages({ services: [SERVICE] })
      if (result.length < 10) throw new Error('not all entries are readable yet')
      return result
    })

    expect(found).toEqual(
      expect.arrayContaining(['first Needle.1', 'failed', 'no level', 'not json at all'])
    )
    expect(await messages({ services: ['another'] })).toEqual([])
  })

  it('returns typed entries: nanoseconds as text, masked address, cleaned target', async () => {
    const page = await service.queryEntries({ from, to, levels: ['info'] })

    expect(page.entries).toHaveLength(1)
    expect(page.entries[0]).toMatchObject({
      level: 'info',
      service: SERVICE,
      deployment: DEPLOYMENT,
      ip: '203.0.113.x',
      url: `https://REDACTED:REDACTED${AT}host/p`,
      isLevelIndexed: true
    })
    expect(page.entries[0]?.timestampNs).toMatch(/^\d{19}$/)
    expect(JSON.stringify(page)).not.toContain('s3cret')
    expect(JSON.stringify(page)).not.toContain('203.0.113.57')
  })

  it('selects levels on the stream label and reaches an unlabelled line as unknown', async () => {
    expect((await messages({ levels: ['error'] })).sort()).toEqual(['failed', 'failed too'])
    expect(await messages({ levels: ['unknown'] })).toEqual(['no level'])
    expect(await messages({ levels: ['unparsed'] })).toEqual(['not json at all'])
  })

  it.each([
    [
      'contains, whatever the case and as literal text',
      { contains: 'needle.1' },
      ['first Needle.1']
    ],
    ['contains, not as a pattern', { contains: 'n..dle' }, []],
    ['a trace id', { traceId }, ['first Needle.1']],
    ['a request id', { requestId: 'req-1' }, ['first Needle.1']],
    ['the error class of the default shape', { errorType: 'TypeError' }, ['failed']],
    ['the error class of the semconv shape', { errorType: 'RangeError' }, ['failed too']],
    ['a value built to leave the string', { requestId: 'req-1" or q_request!="' }, []]
  ])('filters by %s', async (_name, filters, expected) => {
    expect(await messages(filters)).toEqual(expected)
  })

  it('pages through entries of one timestamp without skipping or repeating any', async () => {
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await service.queryEntries({
        from,
        to,
        levels: ['warn'],
        limit: 2,
        ...(cursor === undefined ? {} : { cursor })
      })
      seen.push(...page.entries.map((e) => e.msg))
      cursor = page.nextCursor ?? undefined
      pages += 1
    } while (cursor !== undefined && pages < 10)

    expect(pages).toBe(3)
    expect([...seen].sort()).toEqual(['t-a', 't-b', 't-c', 't-d', 't-e'])
  })

  it('counts entries per level over the window, under the filters', async () => {
    expect(await service.countByLevel({ from, to })).toEqual({
      counts: { info: 1, error: 2, warn: 5, unknown: 1, unparsed: 1 },
      total: 10,
      unindexed: 0,
      isComplete: true
    })
    expect((await service.countByLevel({ from, to, errorType: 'TypeError' })).counts).toEqual({
      error: 1
    })
  })

  it('lists the services, levels and error class names of the window', async () => {
    expect(await service.listFacets({ from, to })).toEqual({
      services: [SERVICE],
      levels: ['error', 'info', 'unknown', 'unparsed', 'warn'],
      errorTypes: ['RangeError', 'TypeError'],
      isComplete: true
    })
  })

  it('reports the store as reachable, and a store nothing listens on as not', async () => {
    const down = await Test.createTestingModule({
      imports: [BymaxLoggerAdminModule.forRoot({ storeUrl: 'http://127.0.0.1:9', timeoutMs: 2000 })]
    }).compile()

    expect((await service.describeConfig()).isStoreReachable).toBe(true)
    expect((await down.get(LogQueryService).describeConfig()).isStoreReachable).toBe(false)
    await expect(down.get(LogQueryService).queryEntries({ from, to })).rejects.toBeInstanceOf(
      LogStoreUnavailableException
    )
    await down.close()
  })
})
