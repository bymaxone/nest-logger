/**
 * Pins the count over time and the count by event: what they ask the store, what they refuse before
 * asking, and what they make of the answer.
 *
 * Layer: server, tests. The admin subpath.
 */
import { resolveAdminOptions } from '../config/resolve-admin-options'
import type { BymaxLoggerAdminModuleOptions } from '../interfaces/admin-options.interface'
import { fakeStore, streamOf } from '../test-support'
import { LogQueryService } from './log-query.service'

const FROM = Date.UTC(2026, 11, 1, 0, 0, 0)
const MINUTE = 60_000
const TO = FROM + 10 * MINUTE

function create(
  options: BymaxLoggerAdminModuleOptions,
  ...answers: Parameters<typeof fakeStore>
): { service: LogQueryService; seen: ReturnType<typeof fakeStore>['seen'] } {
  const store = fakeStore(...answers)
  const service = new LogQueryService(
    resolveAdminOptions({ storeUrl: 'http://loki.local:3100', ...options, fetch: store.fetch })
  )
  return { service, seen: store.seen }
}

/** A service whose store answers each request by the text of its query. */
function createByQuery(
  options: BymaxLoggerAdminModuleOptions,
  answer: (query: string) => unknown
): { service: LogQueryService; queries: string[] } {
  const queries: string[] = []
  const service = new LogQueryService(
    resolveAdminOptions({
      storeUrl: 'http://loki.local:3100',
      ...options,
      fetch: async (url) => {
        const query = new URL(url).searchParams.get('query') ?? ''
        queries.push(query)
        const body = answer(query)
        if (typeof body === 'number') return { ok: false, status: body, body: null }
        return { ok: true, status: 200, body: streamOf(JSON.stringify(body)) }
      }
    })
  )
  return { service, queries }
}

async function codeOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return (error as { getResponse(): unknown }).getResponse()
  }
  return undefined
}

/** A point of a range answer: where the bucket is evaluated (a multiple of the step), in seconds, and its count. */
const point = (bucket: number, step: number, count: number): [number, string] => [
  (FROM + (bucket + 1) * step) / 1000,
  String(count)
]

const matrix = (...series: { metric: Record<string, string>; values: unknown[] }[]): unknown => ({
  status: 'success',
  data: { resultType: 'matrix', result: series }
})

const vector = (
  ...series: { metric: Record<string, string>; value: [number, string] }[]
): unknown => ({
  status: 'success',
  data: { resultType: 'vector', result: series }
})

describe('LogQueryService.countByLevelOverTime', () => {
  // Protects the bucket arithmetic: evaluations sit on multiples of the step and the range of each is
  // moved back with an offset, so a bucket holds [start, start + step) and the buckets tile the window.
  it('asks one range query whose evaluations are multiples of the step', async () => {
    const { service, seen } = create({}, matrix())

    await service.countByLevelOverTime({ from: FROM, to: TO, stepMs: 2 * MINUTE })

    const [request] = seen
    expect(seen).toHaveLength(1)
    expect(request?.method).toBe('GET')
    expect(request?.url.pathname).toBe('/loki/api/v1/query_range')
    expect(request?.url.searchParams.get('query')).toBe(
      'sum by (level) (count_over_time({service_name=~".+"} [120000ms] offset 1ms))'
    )
    expect(request?.url.searchParams.get('start')).toBe(
      String(BigInt(FROM + 2 * MINUTE) * 1_000_000n)
    )
    expect(request?.url.searchParams.get('end')).toBe(String(BigInt(TO) * 1_000_000n))
    expect(request?.url.searchParams.get('step')).toBe('120000ms')
  })

  // Protects the window that already lines up: no offset is written.
  it('writes no offset when the window starts one millisecond past a multiple of the step', async () => {
    const { service, seen } = create({}, matrix())
    const from = FROM + 1

    await service.countByLevelOverTime({ from, to: from + 5 * MINUTE, stepMs: MINUTE })

    expect(seen[0]?.url.searchParams.get('query')).toBe(
      'sum by (level) (count_over_time({service_name=~".+"} [60000ms]))'
    )
  })

  // Protects the offset of a window that does not start on a multiple of the step.
  it('moves the range of each evaluation back by what lines the window up with the step', async () => {
    const { service, seen } = create({}, matrix())
    const from = FROM + 7_000

    await service.countByLevelOverTime({ from, to: from + 5 * MINUTE, stepMs: MINUTE })

    const url = seen[0]?.url
    expect(url?.searchParams.get('query')).toContain('[60000ms] offset 53001ms)')
    expect(url?.searchParams.get('start')).toBe(
      String(BigInt(from + MINUTE - 1 + 53_001) * 1_000_000n)
    )
    expect(url?.searchParams.get('end')).toBe(
      String(BigInt(from + 5 * MINUTE - 1 + 53_001) * 1_000_000n)
    )
  })

  // Protects the filters of a count: the same ones as countByLevel, tenant included, and never levels.
  it('writes the filters of a count and ignores a level filter', async () => {
    const { service, seen } = create({ selector: { service_name: 'api' } }, matrix())

    await service.countByLevelOverTime({
      from: FROM,
      to: TO,
      stepMs: MINUTE,
      services: ['a'],
      tenantId: 't-1',
      levels: ['error']
    } as never)

    expect(seen[0]?.url.searchParams.get('query')).toBe(
      'sum by (level) (count_over_time({service_name="api",service_name=~"a"} | json q_tenant="tenantId" | __error__="" | q_tenant="t-1" [60000ms] offset 1ms))'
    )
  })

  // Protects the result: every bucket, every level, zero where the store sent nothing.
  it('returns every bucket with every level, zero-filled', async () => {
    const step = 5 * MINUTE
    const { service } = create(
      {},
      matrix(
        { metric: { level: 'error' }, values: [point(1, step, 2)] },
        { metric: { level: 'info' }, values: [point(0, step, 4), point(1, step, 1)] },
        { metric: {}, values: [point(0, step, 3), point(1, step, 5)] }
      )
    )

    const series = await service.countByLevelOverTime({ from: FROM, to: TO, stepMs: step })

    expect(series).toEqual({
      stepMs: step,
      buckets: [
        { start: FROM, counts: { error: 0, info: 4 } },
        { start: FROM + step, counts: { error: 2, info: 1 } }
      ],
      unindexed: 8,
      isComplete: true
    })
  })

  // Protects the number of buckets of a window that does not start at the epoch: it is the width of the
  // window over the step, so a window from minute 1 to minute 6 holds 5 buckets, and a width taken as
  // the sum of its ends would hold 7. A window starting at 0 cannot tell the two apart.
  it('counts the buckets by the width of a window that starts after the epoch', async () => {
    const { service } = create({}, matrix())

    const series = await service.countByLevelOverTime({
      from: MINUTE,
      to: 6 * MINUTE,
      stepMs: MINUTE
    })

    expect(series.buckets.map((bucket) => bucket.start)).toEqual([
      MINUTE,
      2 * MINUTE,
      3 * MINUTE,
      4 * MINUTE,
      5 * MINUTE
    ])
  })

  // Protects the bucket of a point: a float of seconds cannot hold the nanosecond, so the point
  // lands on its bucket whether it reads as the last instant of it or as the first of the next.
  it.each([
    ['just before the end of the bucket', (FROM + 2 * MINUTE) / 1000 - 0.001],
    ['at the end of the bucket', (FROM + 2 * MINUTE) / 1000],
    ['a float short of the end', (FROM + 2 * MINUTE) / 1000 - 1e-7]
  ])('places a point %s in the first bucket', async (_name, seconds) => {
    const { service } = create({}, matrix({ metric: { level: 'info' }, values: [[seconds, '3']] }))

    const series = await service.countByLevelOverTime({ from: FROM, to: TO, stepMs: 2 * MINUTE })

    expect(series.buckets[0]).toEqual({ start: FROM, counts: { info: 3 } })
    expect(series.buckets[1]?.counts).toEqual({ info: 0 })
  })

  // Protects the first and last bucket of the window: neither falls off the array.
  it('places the first and the last bucket', async () => {
    const step = 2 * MINUTE
    const { service } = create(
      {},
      matrix({ metric: { level: 'info' }, values: [point(0, step, 1), point(4, step, 9)] })
    )

    const series = await service.countByLevelOverTime({ from: FROM, to: TO, stepMs: step })

    expect(series.buckets.map((bucket) => bucket.counts.info)).toEqual([1, 0, 0, 0, 9])
    expect(series.buckets.map((bucket) => bucket.start)).toEqual([
      FROM,
      FROM + step,
      FROM + 2 * step,
      FROM + 3 * step,
      FROM + 4 * step
    ])
  })

  // Protects the completeness flag: a warning, a series with no points and a point out of the window
  // each mean the reading is partial.
  it.each([
    ['a warning', { ...(matrix() as object), warnings: ['limited'] }],
    [
      'a series with no list of points',
      matrix({ metric: { level: 'info' }, values: 'x' as never })
    ],
    ['a point that is not a pair', matrix({ metric: { level: 'info' }, values: ['x'] })],
    ['a point outside the window', matrix({ metric: { level: 'info' }, values: [[1, '3']] })],
    [
      'a count that is not a number',
      matrix({ metric: { level: 'info' }, values: [[(FROM + MINUTE) / 1000, 'x']] })
    ]
  ])('is incomplete on %s', async (_name, answer) => {
    const { service } = create({}, answer)

    expect(
      (await service.countByLevelOverTime({ from: FROM, to: TO, stepMs: MINUTE })).isComplete
    ).toBe(false)
  })

  // Protects the answer of a store that refuses the query: the same empty, incomplete reading the
  // other counts give.
  it('answers empty and incomplete when the store refuses the query', async () => {
    const { service } = create({}, { refuse: 400 })

    expect(await service.countByLevelOverTime({ from: FROM, to: TO, stepMs: 5 * MINUTE })).toEqual({
      stepMs: 5 * MINUTE,
      buckets: [
        { start: FROM, counts: {} },
        { start: FROM + 5 * MINUTE, counts: {} }
      ],
      unindexed: 0,
      isComplete: false
    })
  })

  // Protects the other failures of the store: they are not an empty reading.
  it('reports a store that cannot answer', async () => {
    const { service } = create({}, new Error('refused'))

    expect(
      await codeOf(service.countByLevelOverTime({ from: FROM, to: TO, stepMs: MINUTE }))
    ).toMatchObject({ code: 'logger.store_unavailable' })
  })

  // Protects the unreadable answer: a store that sends no list of results is unavailable.
  it('reports an answer with no result list as an unavailable store', async () => {
    const { service } = create({}, { data: {} })

    expect(
      await codeOf(service.countByLevelOverTime({ from: FROM, to: TO, stepMs: MINUTE }))
    ).toMatchObject({ code: 'logger.store_unavailable' })
  })

  // Protects the bounds: each refusal comes before any request and names the parameter.
  it.each([
    ['a step that is not a number', 'x', 'logger.invalid_query', 'stepMs'],
    ['a step that is not an integer', 90_000.5, 'logger.invalid_query', 'stepMs'],
    ['a step under the minimum', 999, 'logger.invalid_query', 'stepMs'],
    ['a step that does not divide the window', 7 * MINUTE, 'logger.invalid_query', 'stepMs'],
    ['a step that makes more than 200 buckets', 1000, 'logger.limit_exceeded', 'stepMs'],
    ['a missing step', undefined, 'logger.invalid_query', 'stepMs']
  ])('refuses %s', async (_name, stepMs, code, parameter) => {
    const { service, seen } = create({}, matrix())

    expect(
      await codeOf(service.countByLevelOverTime({ from: FROM, to: TO, stepMs } as never))
    ).toMatchObject({ code, details: { parameter } })
    expect(seen).toHaveLength(0)
  })

  // Protects the largest legal count: 200 buckets, and the minimum step.
  it('accepts exactly 200 buckets and exactly the minimum step', async () => {
    const { service } = create({}, matrix())

    const wide = await service.countByLevelOverTime({
      from: FROM,
      to: FROM + 200_000,
      stepMs: 1000
    })
    const one = await service.countByLevelOverTime({ from: FROM, to: FROM + 1000, stepMs: 1000 })

    expect(wide.buckets).toHaveLength(200)
    expect(one.buckets).toHaveLength(1)
  })

  // Protects the window bound: the step does not lift it.
  it('refuses a window past the configured maximum, whatever the step', async () => {
    const { service } = create({ maxWindowMs: 60 * MINUTE }, matrix())

    expect(
      await codeOf(
        service.countByLevelOverTime({ from: FROM, to: FROM + 61 * MINUTE, stepMs: 61 * MINUTE })
      )
    ).toMatchObject({ code: 'logger.limit_exceeded', details: { parameter: 'to' } })
  })
})

const NAMED =
  '| json q_event="[\\"event.name\\"]" | __error__="" | q_event=~"[a-z0-9][a-z0-9_]*(\\\\.[a-z0-9_]+)*" | q_event=~"[a-z0-9][a-z0-9_.]{0,127}"'

describe('LogQueryService.countByEvent', () => {
  const window = `[${TO - FROM}ms]`

  /** The answers of the three queries: the most frequent names, the named entries, all with a name. */
  function answers(top: unknown, valid: number, all: number): (query: string) => unknown {
    return (query) => {
      if (query.startsWith('topk(')) return top
      return vector({ metric: {}, value: [0, String(query.includes('q_event!=""') ? all : valid)] })
    }
  }

  // Protects the three queries: the names inside the grammar, bounded by topk; their total; and every
  // entry that carries a name, so that what the grammar left out is known.
  it('asks for the top names, the named total and the total of all names', async () => {
    const { service, queries } = createByQuery({}, answers(vector(), 0, 0))

    await service.countByEvent({ from: FROM, to: TO })

    expect([...queries].sort()).toEqual(
      [
        `topk(20, sum by (q_event) (count_over_time({service_name=~".+"} ${NAMED} ${window})))`,
        `sum(count_over_time({service_name=~".+"} ${NAMED} ${window}))`,
        `sum(count_over_time({service_name=~".+"} | json q_event="[\\"event.name\\"]" | __error__="" | q_event!="" ${window}))`
      ].sort()
    )
  })

  // Protects the configured field: the query reads the field the logger writes.
  it('reads the configured event field', async () => {
    const { service, queries } = createByQuery({ eventNameField: 'evt' }, answers(vector(), 0, 0))

    await service.countByEvent({ from: FROM, to: TO })

    expect(queries.every((query) => query.includes('q_event="[\\"evt\\"]"'))).toBe(true)
  })

  // Protects the filters of a count, tenant included.
  it('writes the filters of a count', async () => {
    const { service, queries } = createByQuery({}, answers(vector(), 0, 0))

    await service.countByEvent({ from: FROM, to: TO, tenantId: 't-1', errorType: 'TypeError' })

    expect(queries.every((query) => query.includes('q_tenant="t-1"'))).toBe(true)
    expect(queries.every((query) => query.includes('q_error="TypeError"'))).toBe(true)
  })

  // Protects the result: sorted by count and then name, with the rest and the dropped worked out.
  it('sorts the names, and works out the others and the dropped', async () => {
    const top = vector(
      { metric: { q_event: 'b.two' }, value: [0, '5'] },
      { metric: { q_event: 'a.one' }, value: [0, '5'] },
      { metric: { q_event: 'c.three' }, value: [0, '9'] }
    )
    const { service } = createByQuery({}, answers(top, 25, 31))

    expect(await service.countByEvent({ from: FROM, to: TO, limit: 3 })).toEqual({
      events: [
        { event: 'c.three', count: 9 },
        { event: 'a.one', count: 5 },
        { event: 'b.two', count: 5 }
      ],
      total: 25,
      others: 6,
      dropped: 6,
      isComplete: true
    })
  })

  // Protects the empty window: no series at all is zero, not a failure.
  it('counts an empty window as zero', async () => {
    const { service } = createByQuery({}, () => vector())

    expect(await service.countByEvent({ from: FROM, to: TO })).toEqual({
      events: [],
      total: 0,
      others: 0,
      dropped: 0,
      isComplete: true
    })
  })

  // Protects the clamp: two reads that disagree never make a negative count.
  it('never reports a negative rest or a negative dropped', async () => {
    const top = vector({ metric: { q_event: 'a.one' }, value: [0, '9'] })
    const { service } = createByQuery({}, answers(top, 5, 3))

    expect(await service.countByEvent({ from: FROM, to: TO })).toMatchObject({
      total: 5,
      others: 0,
      dropped: 0
    })
  })

  // Protects the partial readings: a name outside the grammar, a count that is not a number and a
  // warning each make the answer incomplete, and the name is not returned.
  it.each([
    ['a name outside the grammar', vector({ metric: { q_event: 'Bad Name' }, value: [0, '1'] })],
    ['a name that is too long', vector({ metric: { q_event: 'a'.repeat(129) }, value: [0, '1'] })],
    ['a count that is not a number', vector({ metric: { q_event: 'a.b' }, value: [0, 'x'] })],
    ['a warning', { ...(vector() as object), warnings: ['limited'] }]
  ])('is incomplete on %s', async (_name, top) => {
    const { service } = createByQuery({}, answers(top, 0, 0))

    const counts = await service.countByEvent({ from: FROM, to: TO })

    expect(counts.isComplete).toBe(false)
    expect(counts.events).toEqual([])
  })

  // Protects the refusal of any one of the three queries: each alone makes the answer empty and
  // incomplete, whichever of the three the store refused.
  it.each([
    ['the top names', (query: string) => query.startsWith('topk(')],
    [
      'the named total',
      (query: string) => !query.startsWith('topk(') && !query.includes('q_event!=""')
    ],
    [
      'the total of all names',
      (query: string) => query.includes('q_event!=""') && !query.startsWith('topk(')
    ]
  ])('answers empty and incomplete when the store refuses %s', async (_name, refused) => {
    const { service } = createByQuery({}, (query) =>
      refused(query) ? 400 : answers(vector(), 0, 0)(query)
    )

    expect(await service.countByEvent({ from: FROM, to: TO })).toEqual({
      events: [],
      total: 0,
      others: 0,
      dropped: 0,
      isComplete: false
    })
  })

  // Protects the smallest legal limit.
  it('accepts a limit of one name', async () => {
    const { service, queries } = createByQuery({}, answers(vector(), 0, 0))

    await service.countByEvent({ from: FROM, to: TO, limit: 1 })

    expect(queries.some((query) => query.startsWith('topk(1, '))).toBe(true)
  })

  // Protects the totals: a count that is not a number is not a total.
  it('is incomplete when a total is not a number', async () => {
    const { service } = createByQuery({}, (query) =>
      query.startsWith('topk(') ? vector() : vector({ metric: {}, value: [0, 'x'] })
    )

    expect(await service.countByEvent({ from: FROM, to: TO })).toMatchObject({
      total: 0,
      isComplete: false
    })
  })

  // Protects the refusal of a query by the store: empty and incomplete, as the other counts.
  it('answers empty and incomplete when the store refuses a query', async () => {
    const { service } = createByQuery({}, (query) => (query.startsWith('topk(') ? 400 : vector()))

    expect(await service.countByEvent({ from: FROM, to: TO })).toEqual({
      events: [],
      total: 0,
      others: 0,
      dropped: 0,
      isComplete: false
    })
  })

  // Protects the refusal of a read the surface was told it cannot do.
  it('refuses with a clear error when event names are off', async () => {
    const { service, seen } = create({ eventNameField: false }, vector())

    expect(await codeOf(service.countByEvent({ from: FROM, to: TO }))).toEqual({
      code: 'logger.not_configured',
      message: 'Event names are not enabled.',
      details: { parameter: 'eventNameField' }
    })
    expect(seen).toHaveLength(0)
  })

  // Protects the bound on the number of names.
  it.each([
    ['zero', 0, 'logger.invalid_query'],
    ['a fraction', 1.5, 'logger.invalid_query'],
    ['101', 101, 'logger.limit_exceeded']
  ])('refuses a limit of %s', async (_name, limit, code) => {
    const { service, seen } = create({}, vector())

    expect(await codeOf(service.countByEvent({ from: FROM, to: TO, limit }))).toMatchObject({
      code,
      details: { parameter: 'limit' }
    })
    expect(seen).toHaveLength(0)
  })

  // Protects the largest legal limit.
  it('asks for as many names as the limit says, up to 100', async () => {
    const { service, queries } = createByQuery({}, answers(vector(), 0, 0))

    await service.countByEvent({ from: FROM, to: TO, limit: 100 })

    expect(queries.some((query) => query.startsWith('topk(100, '))).toBe(true)
  })

  // Protects the window bound.
  it('refuses a window past the configured maximum', async () => {
    const { service, seen } = create({ maxWindowMs: MINUTE }, vector())

    expect(await codeOf(service.countByEvent({ from: FROM, to: TO }))).toMatchObject({
      code: 'logger.limit_exceeded'
    })
    expect(seen).toHaveLength(0)
  })

  // Protects the unreadable answer.
  it('reports an answer with no result list as an unavailable store', async () => {
    const { service } = createByQuery({}, () => ({ data: {} }))

    expect(await codeOf(service.countByEvent({ from: FROM, to: TO }))).toMatchObject({
      code: 'logger.store_unavailable'
    })
  })
})

describe('the tenant filter of a count', () => {
  // Protects the family: countByLevel takes the same filter as the two new counts.
  it('is written by countByLevel too, escaped like a request id', async () => {
    const { service, seen } = create({}, vector())

    await service.countByLevel({ from: FROM, to: TO, tenantId: 'a"b\\c' })

    expect(seen[0]?.url.searchParams.get('query')).toContain('q_tenant="a\\"b\\\\c"')
  })

  // Protects the value rules: the same refusals as every other filter value.
  it.each([
    ['empty', '', 'logger.invalid_query'],
    ['not text', 7, 'logger.invalid_query'],
    ['with a control character', 'a\nb', 'logger.invalid_query'],
    ['too long', 'a'.repeat(257), 'logger.limit_exceeded']
  ])('refuses a tenant that is %s', async (_name, tenantId, code) => {
    const { service, seen } = create({}, vector())

    expect(
      await codeOf(service.countByLevel({ from: FROM, to: TO, tenantId } as never))
    ).toMatchObject({ code, details: { parameter: 'tenantId' } })
    expect(seen).toHaveLength(0)
  })
})
