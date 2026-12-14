/**
 * Pins the log query service: what it asks the store, what it refuses before asking, and what it
 * makes of the answer.
 *
 * Layer: server, tests. The admin subpath.
 */
import { Logger } from '@nestjs/common'

import { resolveAdminOptions } from '../config/resolve-admin-options'
import type { BymaxLoggerAdminModuleOptions } from '../interfaces/admin-options.interface'
import type { LogQueryPage } from '../types/log-query.types'
import { fakeStore, rangeAnswer, streamOf } from '../test-support'
import { LogQueryService } from './log-query.service'

const FROM = Date.UTC(2026, 11, 1, 0, 0, 0)
const TO = FROM + 60 * 60 * 1000
const LABELS = { service_name: 'api', level: 'info' }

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

/** A range answer whose rows need not be the pairs of strings the store promises. */
function answerOf(values: unknown[][]): unknown {
  return { data: { result: [{ stream: LABELS, values }] } }
}

async function codeOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return (error as { getResponse(): unknown }).getResponse()
  }
  return undefined
}

describe('LogQueryService.queryEntries', () => {
  it('asks only for GET of the range path, inside the window, newest first', async () => {
    const { service, seen } = create({}, rangeAnswer({ labels: LABELS, values: [['1', 'a']] }))

    await service.queryEntries({ from: FROM, to: TO })

    const [request] = seen
    expect(seen).toHaveLength(1)
    expect(request?.method).toBe('GET')
    expect(request?.url.pathname).toBe('/loki/api/v1/query_range')
    expect(request?.url.searchParams.get('start')).toBe(`${FROM}000000`)
    expect(request?.url.searchParams.get('end')).toBe(`${TO}000000`)
    expect(request?.url.searchParams.get('direction')).toBe('backward')
    expect(request?.url.searchParams.get('query')).toBe('{service_name=~".+"}')
  })

  it('takes Date objects as well as epoch milliseconds', async () => {
    const { service, seen } = create({}, rangeAnswer())

    await service.queryEntries({ from: new Date(FROM), to: new Date(TO) })

    expect(seen[0]?.url.searchParams.get('start')).toBe(`${FROM}000000`)
  })

  it('appends the fixed selector to every query and never lets a filter replace it', async () => {
    const { service, seen } = create({ selector: { service_name: 'api' } }, rangeAnswer())

    await service.queryEntries({ from: FROM, to: TO, levels: ['error', 'warn'], services: ['b'] })

    expect(seen[0]?.url.searchParams.get('query')).toBe(
      '{service_name="api",level=~"error|warn",service_name=~"b"}'
    )
  })

  it('writes every filter as a line filter or a condition on a parsed field', async () => {
    const { service, seen } = create({}, rangeAnswer())

    await service.queryEntries({
      from: FROM,
      to: TO,
      contains: 'A.b',
      traceId: 'a'.repeat(32),
      requestId: 'r-1',
      errorType: 'TypeError'
    })

    expect(seen[0]?.url.searchParams.get('query')).toBe(
      '{service_name=~".+"} |~ "(?i)A\\\\.b" ' +
        '| json q_trace="trace_id", q_request="requestId", ' +
        'q_error="[\\"error.type\\"]", q_err="err.type" | __error__="" ' +
        `| q_trace="${'a'.repeat(32)}" | q_request="r-1" ` +
        '| q_error="TypeError" or q_err="TypeError"'
    )
  })

  describe('a value that tries to leave its place in the query', () => {
    const HOSTILE = ['"} |= "x', 'a\\', '}', '|', '`', 'a" or q_err!="']
    const CASES: [string, (value: string) => object][] = [
      ['levels', (value) => ({ levels: [value] })],
      ['services', (value) => ({ services: [value] })],
      ['contains', (value) => ({ contains: value })],
      ['requestId', (value) => ({ requestId: value })],
      ['errorType', (value) => ({ errorType: value })]
    ]
    /** The query with every string literal emptied: what is left is its structure. */
    const skeleton = (query: string): string => query.replace(/"(?:\\.|[^"\\])*"/g, '""')

    it.each(CASES)('stays inside a string literal in %s', async (_name, build) => {
      for (const hostile of HOSTILE) {
        const { service, seen } = create({}, rangeAnswer())

        await service.queryEntries({ from: FROM, to: TO, ...build(hostile) })
        await service.queryEntries({ from: FROM, to: TO, ...build('plain') })

        const [sent, benign] = seen.map((r) => skeleton(r.url.searchParams.get('query') ?? ''))
        expect(sent).toBe(benign)
      }
    })

    it.each(CASES)('refuses a newline in %s before any request', async (name, build) => {
      const { service, seen } = create({}, rangeAnswer())

      expect(
        await codeOf(service.queryEntries({ from: FROM, to: TO, ...build('a\nb') }))
      ).toMatchObject({ code: 'logger.invalid_query', details: { parameter: name } })
      expect(seen).toHaveLength(0)
    })
  })

  it.each([
    ['an empty list of levels', { levels: [] }],
    ['levels that are not a list', { levels: 'info' as unknown as string[] }],
    ['an empty service', { services: [''] }],
    ['a service that is not text', { services: [3 as unknown as string] }],
    ['a text that is not text', { contains: 7 as unknown as string }],
    ['a short trace id', { traceId: 'abc' }],
    ['a trace id in upper case', { traceId: 'A'.repeat(32) }],
    ['a trace id that is not text', { traceId: ['a'.repeat(32)] as unknown as string }],
    ['an empty request id', { requestId: '' }],
    ['a control character in the error type', { errorType: 'a\u0000b' }],
    ['a limit of zero', { limit: 0 }],
    ['a fractional limit', { limit: 1.5 }],
    ['a cursor that is not a cursor', { cursor: 'x" } or {a="b' }],
    ['a cursor that is not text', { cursor: 5 as unknown as string }],
    ['a cursor with a sign', { cursor: '-1:1' }],
    ['a cursor with a count of seven digits', { cursor: `${FROM}000000:1234567` }],
    ['a cursor before the window', { cursor: '5:1' }],
    ['a cursor at the end of the window', { cursor: `${TO}000000:1` }],
    ['a fractional time', { from: 1.5 }],
    ['an infinite time', { to: Number.POSITIVE_INFINITY }],
    ['a time that is not a number', { from: '1' as unknown as number }]
  ])('refuses %s before any request', async (_name, extra) => {
    const { service, seen } = create({}, rangeAnswer())

    const body = await codeOf(service.queryEntries({ from: FROM, to: TO, ...extra }))

    expect(body).toMatchObject({ code: 'logger.invalid_query' })
    expect(seen).toHaveLength(0)
  })

  it.each([
    ['a value past 256 characters', { services: ['a'.repeat(257)] }],
    ['more than 32 values', { levels: Array.from({ length: 33 }, () => 'info') }],
    ['a limit past the bound', { limit: 501 }],
    ['a text past 256 characters', { contains: 'a'.repeat(257) }]
  ])('answers limit_exceeded for %s, before any request', async (_name, extra) => {
    const { service, seen } = create({}, rangeAnswer())

    const body = await codeOf(service.queryEntries({ from: FROM, to: TO, ...extra }))

    expect(body).toMatchObject({ code: 'logger.limit_exceeded' })
    expect(seen).toHaveLength(0)
  })

  it.each([
    ['an inverted window', FROM, FROM - 1],
    ['an empty window', FROM, FROM],
    ['a window that is not a number', FROM, Number.NaN],
    ['a negative start', -1, TO]
  ])('refuses %s', async (_name, from, to) => {
    const { service, seen } = create({}, rangeAnswer())

    expect(await codeOf(service.queryEntries({ from, to }))).toMatchObject({
      code: 'logger.invalid_query'
    })
    expect(seen).toHaveLength(0)
  })

  it('bounds the window itself, not only the result count', async () => {
    const { service, seen } = create({ maxWindowMs: 60_000 }, rangeAnswer())

    expect(await codeOf(service.queryEntries({ from: FROM, to: FROM + 60_001 }))).toMatchObject({
      code: 'logger.limit_exceeded',
      details: { parameter: 'to' }
    })
    await service.queryEntries({ from: FROM, to: FROM + 60_000 })
    expect(seen).toHaveLength(1)
  })

  it('merges streams newest first and keeps timestamps as text', async () => {
    const { service } = create(
      {},
      rangeAnswer(
        { labels: { ...LABELS }, values: [[`${FROM}000001`, 'older']] },
        { labels: { ...LABELS, level: 'error' }, values: [[`${FROM}000002`, 'newer']] }
      )
    )

    const page = await service.queryEntries({ from: FROM, to: TO })

    expect(page.entries.map((e) => e.msg)).toEqual(['newer', 'older'])
    expect(page.entries[0]?.timestampNs).toBe(`${FROM}000002`)
    expect(page.entries[0]?.level).toBe('error')
    expect(page.nextCursor).toBeNull()
  })

  it('ignores a value the store sent that is not a pair of texts', async () => {
    const answer = {
      data: {
        result: [
          {
            stream: { ...LABELS, n: 3 },
            values: [
              [1, 'x'],
              [`${FROM}000002`, 3],
              [`${FROM}000005`, 'ok']
            ]
          }
        ]
      }
    }
    const { service } = create({}, answer)

    const page = await service.queryEntries({ from: FROM, to: TO })

    expect(page.entries.map((e) => [e.timestampNs, e.msg])).toEqual([[`${FROM}000005`, 'ok']])
  })

  describe('paging', () => {
    const values = (n: number, ts: string): [string, string][] =>
      Array.from({ length: n }, (_, i) => [ts, `line-${i}`])

    const at = (offset: number): string => `${FROM + offset}000000`

    it('returns a cursor when the window holds more, and null at the end', async () => {
      const { service } = create(
        {},
        rangeAnswer({
          labels: LABELS,
          values: [
            [at(30), 'c'],
            [at(20), 'b'],
            [at(10), 'a']
          ]
        }),
        rangeAnswer({
          labels: LABELS,
          values: [
            [at(20), 'b'],
            [at(10), 'a']
          ]
        })
      )

      const first = await service.queryEntries({ from: FROM, to: TO, limit: 2 })
      const second = await service.queryEntries({
        from: FROM,
        to: TO,
        limit: 2,
        cursor: first.nextCursor as string
      })

      expect(first.entries.map((e) => e.msg)).toEqual(['c', 'b'])
      expect(first.nextCursor).toBe(`${at(20)}:1`)
      expect(second.entries.map((e) => e.msg)).toEqual(['a'])
      expect(second.nextCursor).toBeNull()
    })

    it('neither skips nor repeats entries that share a timestamp across pages', async () => {
      const all = values(5, at(50))
      const answer = (limit: number): unknown =>
        rangeAnswer({ labels: LABELS, values: all.slice(0, limit) })
      const { service, seen } = create({}, answer(3), answer(5), answer(5))

      const first = await service.queryEntries({ from: FROM, to: TO, limit: 2 })
      const second = await service.queryEntries({
        from: FROM,
        to: TO,
        limit: 2,
        cursor: first.nextCursor as string
      })
      const third = await service.queryEntries({
        from: FROM,
        to: TO,
        limit: 2,
        cursor: second.nextCursor as string
      })

      expect([first, second, third].flatMap((p) => p.entries.map((e) => e.msg))).toEqual(
        all.map(([, line]) => line)
      )
      expect(first.nextCursor).toBe(`${at(50)}:2`)
      expect(second.nextCursor).toBe(`${at(50)}:4`)
      expect(third.nextCursor).toBeNull()
      expect(seen[1]?.url.searchParams.get('end')).toBe(`${FROM + 50}000001`)
      expect(seen[1]?.url.searchParams.get('start')).toBe(`${FROM + 50}000000`)
      expect(seen[1]?.url.searchParams.get('limit')).toBe('1001')
    })

    it('pages one timestamp whole, whatever part of it a limited answer holds', async () => {
      const all = values(4, at(50))
      const part = rangeAnswer({ labels: LABELS, values: [all[3], all[2], all[1]] as never })
      const whole = rangeAnswer({ labels: LABELS, values: all })
      const { service } = create({}, part, whole, whole, whole)

      const first = await service.queryEntries({ from: FROM, to: TO, limit: 2 })
      const second = await service.queryEntries({
        from: FROM,
        to: TO,
        limit: 2,
        cursor: first.nextCursor as string
      })

      expect([...first.entries, ...second.entries].map((e) => e.msg)).toEqual(
        all.map(([, line]) => line)
      )
    })

    it('refuses a timestamp with more entries than one request may read', async () => {
      const { service } = create(
        { maxLimit: 2 },
        rangeAnswer({ labels: LABELS, values: values(5, at(50)) })
      )

      expect(await codeOf(service.queryEntries({ from: FROM, to: TO, limit: 2 }))).toMatchObject({
        code: 'logger.limit_exceeded',
        details: { parameter: 'cursor' }
      })
    })

    it('pages past a timestamp that holds twice the bound', async () => {
      // Scenario: the largest group the reader accepts must not hide the entries older than it.
      const all: [string, string][] = [...values(4, at(50)), [at(10), 'older']]
      const answer = (limit: number): unknown =>
        rangeAnswer({ labels: LABELS, values: all.slice(0, limit) })
      const group = rangeAnswer({ labels: LABELS, values: all.slice(0, 4) })
      const { service } = create({ maxLimit: 2 }, answer(3), group, answer(5))

      const messages: unknown[] = []
      let cursor: string | null = null
      do {
        const page: LogQueryPage = await service.queryEntries({
          from: FROM,
          to: TO,
          limit: 2,
          ...(cursor === null ? {} : { cursor })
        })
        messages.push(...page.entries.map((e) => e.msg))
        cursor = page.nextCursor
      } while (cursor !== null)

      expect(messages).toEqual(all.map(([, line]) => line))
    })

    it('refuses a cursor that would make the store read past twice the bound', async () => {
      const { service, seen } = create({ maxLimit: 2 }, rangeAnswer())

      expect(
        await codeOf(
          service.queryEntries({ from: FROM, to: TO, limit: 2, cursor: `${FROM}000000:999` })
        )
      ).toMatchObject({ code: 'logger.limit_exceeded', details: { parameter: 'cursor' } })
      expect(seen).toHaveLength(0)
    })
  })

  describe('a store that fails', () => {
    it.each([
      ['answers 500', { refuse: 500 }],
      ['is unreachable', new Error('connect ECONNREFUSED 10.0.0.9:3100 secret-token')],
      ['answers a body that is not JSON', undefined],
      ['answers a body of another shape', { data: { result: 'x' } }],
      ['answers a stream of another shape', { data: { result: [{ stream: 1, values: [] }] } }]
    ])('answers store_unavailable when it %s, with library text only', async (_name, answer) => {
      const store = fakeStore(answer)
      const fetch: typeof store.fetch =
        answer === undefined
          ? async () => ({ ok: true, status: 200, body: streamOf('not json') })
          : store.fetch
      const service = new LogQueryService(
        resolveAdminOptions({ storeUrl: 'http://loki.local:3100', fetch })
      )

      const body = await codeOf(service.queryEntries({ from: FROM, to: TO }))

      expect(body).toEqual({
        code: 'logger.store_unavailable',
        message: 'The log store could not answer.'
      })
    })

    it('keeps the original failure on cause and out of the body', async () => {
      const { service } = create({}, new Error('boom'))

      const error = await service.queryEntries({ from: FROM, to: TO }).catch((e: unknown) => e)

      expect((error as Error).cause).toEqual(new Error('boom'))
      expect(JSON.stringify((error as { getResponse(): unknown }).getResponse())).not.toContain(
        'boom'
      )
    })

    it('answers store_unavailable for an answer past maxResponseBytes, and for no body', async () => {
      const big = create(
        { maxResponseBytes: 10 },
        rangeAnswer({ labels: LABELS, values: [['1', 'x'.repeat(50)]] })
      )
      const none = new LogQueryService(
        resolveAdminOptions({
          storeUrl: 'http://loki.local:3100',
          fetch: async () => ({ ok: true, status: 200, body: null })
        })
      )

      expect(await codeOf(big.service.queryEntries({ from: FROM, to: TO }))).toMatchObject({
        code: 'logger.store_unavailable'
      })
      expect(await codeOf(none.queryEntries({ from: FROM, to: TO }))).toMatchObject({
        code: 'logger.store_unavailable'
      })
    })

    it('passes the caller signal and a timeout to the store', async () => {
      const controller = new AbortController()
      const signals: AbortSignal[] = []
      const service = new LogQueryService(
        resolveAdminOptions({
          storeUrl: 'http://loki.local:3100',
          fetch: async (_url, init) => {
            signals.push(init.signal)
            return { ok: true, status: 200, body: streamOf(JSON.stringify(rangeAnswer())) }
          }
        })
      )

      await service.queryEntries({ from: FROM, to: TO, signal: controller.signal })
      controller.abort()

      expect(signals[0]?.aborted).toBe(true)
    })
  })

  it('answers not_configured when no store is set, without any request', async () => {
    const service = new LogQueryService(resolveAdminOptions({}))

    expect(await codeOf(service.queryEntries({ from: FROM, to: TO }))).toEqual({
      code: 'logger.not_configured',
      message: 'No log store is configured.'
    })
  })

  it('sends the authorization only as a header', async () => {
    const { service, seen } = create({ authorization: 'Bearer s3cret' }, rangeAnswer())

    await service.queryEntries({ from: FROM, to: TO })

    expect(seen[0]?.headers.authorization).toBe('Bearer s3cret')
    expect(seen[0]?.url.toString()).not.toContain('s3cret')
  })
})

describe('LogQueryService.countByLevel', () => {
  const vector = (...items: [string | undefined, string][]): unknown => ({
    data: {
      result: items.map(([level, n]) => ({
        metric: level === undefined ? {} : { level },
        value: [1, n]
      }))
    }
  })

  it('counts by level over the half-open window, unindexed entries apart', async () => {
    const { service, seen } = create({}, vector(['info', '7'], ['error', '2'], [undefined, '3']))

    const counts = await service.countByLevel({ from: FROM, to: TO })

    expect(counts).toEqual({
      counts: { info: 7, error: 2 },
      total: 12,
      unindexed: 3,
      isComplete: true
    })
    expect(seen[0]?.url.pathname).toBe('/loki/api/v1/query')
    expect(seen[0]?.url.searchParams.get('query')).toBe(
      'sum by (level) (count_over_time({service_name=~".+"} [3600000ms]))'
    )
    expect(seen[0]?.url.searchParams.get('time')).toBe(`${TO - 1}999999`)
  })

  it('counts under the same filters as the entries', async () => {
    const { service, seen } = create({}, vector())

    await service.countByLevel({
      from: FROM,
      to: TO,
      services: ['api'],
      contains: 'x',
      traceId: 'b'.repeat(32),
      requestId: 'r',
      errorType: 'E'
    })

    const query = seen[0]?.url.searchParams.get('query') ?? ''
    for (const part of [
      'service_name=~"api"',
      '|~ "(?i)x"',
      'q_trace=',
      'q_request=',
      'q_error='
    ]) {
      expect(query).toContain(part)
    }
  })

  it.each([
    ['the store warns that it limited the scan', { data: { result: [] }, warnings: ['limit'] }],
    ['a count is not a number', vector(['info', 'NaN'])],
    ['the store refuses the query as too large', { refuse: 400 }]
  ])('is not complete when %s', async (_name, answer) => {
    const { service } = create({}, answer)

    expect((await service.countByLevel({ from: FROM, to: TO })).isComplete).toBe(false)
  })

  it('refuses a window past the bound, and reports a store that cannot answer', async () => {
    const bounded = create({ maxWindowMs: 1000 }, { data: {} })
    const failing = create({}, { refuse: 500 })

    expect(await codeOf(bounded.service.countByLevel({ from: FROM, to: TO }))).toMatchObject({
      code: 'logger.limit_exceeded'
    })
    expect(
      await codeOf(bounded.service.countByLevel({ from: FROM, to: FROM + 1000 }))
    ).toMatchObject({ code: 'logger.store_unavailable' })
    expect(await codeOf(failing.service.countByLevel({ from: FROM, to: TO }))).toMatchObject({
      code: 'logger.store_unavailable'
    })
  })
})

describe('LogQueryService.listFacets', () => {
  const errors = { data: { result: [{ metric: { q_err: 'B' } }, { metric: { q_error: 'A' } }] } }
  const answers = (): unknown[] => [
    { status: 'success', data: ['b', 'a', 3] },
    { status: 'success' },
    errors
  ]

  it('lists services, levels and error class names, sorted, inside the window', async () => {
    const { service, seen } = create({ selector: { service_name: 'a' } }, ...answers())

    const facets = await service.listFacets({ from: FROM, to: TO })

    expect(facets).toEqual({
      services: ['a', 'b'],
      levels: [],
      errorTypes: ['A', 'B'],
      isComplete: true
    })
    expect(seen.map((r) => r.url.pathname)).toEqual([
      '/loki/api/v1/label/service_name/values',
      '/loki/api/v1/label/level/values',
      '/loki/api/v1/query'
    ])
    expect(seen[0]?.url.searchParams.get('query')).toBe('{service_name="a"}')
  })

  it('is not complete when the store refuses the scan for class names', async () => {
    const { service } = create({}, answers()[0], answers()[1], { refuse: 400 })

    expect(await service.listFacets({ from: FROM, to: TO })).toMatchObject({
      errorTypes: [],
      isComplete: false
    })
  })

  it.each([
    ['a list that is not one', { status: 'success', data: 'x' }],
    ['an answer that is not a success', { data: ['a'] }]
  ])('answers store_unavailable for %s', async (_name, labels) => {
    const { service } = create({}, labels, labels, errors)

    expect(await codeOf(service.listFacets({ from: FROM, to: TO }))).toMatchObject({
      code: 'logger.store_unavailable'
    })
  })

  it('answers store_unavailable for a metric answer of another shape', async () => {
    const { service } = create({}, answers()[0], answers()[1], { data: {} })

    expect(await codeOf(service.listFacets({ from: FROM, to: TO }))).toMatchObject({
      code: 'logger.store_unavailable'
    })
  })
})

describe('LogQueryService.describeConfig', () => {
  it('shows the bounds, the declared retention and the state, never the URL or authorization', async () => {
    const { service, seen } = create(
      { authorization: 'Bearer s3cret', selector: { service_name: 'api' }, retentionHours: 72 },
      { status: 'success', data: ['level'] }
    )

    const config = await service.describeConfig()

    expect(config).toEqual({
      isStoreConfigured: true,
      isStoreReachable: true,
      retentionHours: 72,
      maxWindowMs: 604_800_000,
      maxLimit: 500,
      timeoutMs: 10_000,
      maxResponseBytes: 8_388_608,
      maxFilterValueLength: 256
    })
    expect(seen[0]?.url.pathname).toBe('/loki/api/v1/labels')
    expect(JSON.stringify(config)).not.toContain('s3cret')
    expect(JSON.stringify(config)).not.toContain('loki.local')
  })

  it('reports a store that does not answer, and an unconfigured service, without failing', async () => {
    const down = create({}, new Error('refused'))
    const none = new LogQueryService(resolveAdminOptions({}))

    expect(await down.service.describeConfig()).toMatchObject({
      isStoreConfigured: true,
      isStoreReachable: false,
      retentionHours: null
    })
    expect(await none.describeConfig()).toMatchObject({
      isStoreConfigured: false,
      isStoreReachable: false
    })
  })
})

describe('LogQueryService against a store that answers out of its contract', () => {
  it('reports an unavailable store for a timestamp no date can hold', async () => {
    const { service } = create({}, rangeAnswer({ labels: LABELS, values: [['9'.repeat(25), 'a']] }))

    await expect(codeOf(service.queryEntries({ from: FROM, to: TO }))).resolves.toMatchObject({
      code: 'logger.store_unavailable'
    })
  })

  it('drops the entries outside [from, to)', async () => {
    const values: [string, string][] = [
      [`${TO}000000`, 'at to'],
      [`${TO - 1}999999`, 'last'],
      [`${FROM}000000`, 'first'],
      [`${FROM - 1}999999`, 'before'],
      ['-1', 'negative']
    ]
    const { service } = create({}, rangeAnswer({ labels: LABELS, values }))

    const page = await service.queryEntries({ from: FROM, to: TO })

    expect(page.entries.map((entry) => entry.msg)).toEqual(['last', 'first'])
    expect(page.nextCursor).toBeNull()
  })

  // A full answer says more may be left. With a row dropped from it the page would look short, and
  // the cursor that leads to the rest would be lost.
  it.each([
    ['at or after to', `${TO}000000`],
    ['before from', `${FROM - 1}999999`]
  ])('fails on a full answer that holds a row %s', async (_case, outside) => {
    const values: [string, string][] = [
      [`${FROM + 2}000000`, 'b'],
      [`${FROM + 1}000000`, 'a'],
      [outside, 'outside']
    ]
    const { service } = create({}, rangeAnswer({ labels: LABELS, values }))

    await expect(
      codeOf(service.queryEntries({ from: FROM, to: TO, limit: 2 }))
    ).resolves.toMatchObject({ code: 'logger.store_unavailable' })
  })

  // A row that is not a pair of strings still took a place of a full answer: what is left looks
  // short, and the page must still lead to the next one.
  it.each([
    [
      'one row is not readable',
      [
        ['3', 'c'],
        ['2', null],
        ['1', 'a']
      ],
      '1'
    ],
    [
      'two rows are not readable',
      [
        ['3', 'c'],
        ['2', null],
        [1, 'a']
      ],
      '3'
    ]
  ])('gives a next cursor for a full answer when %s', async (_case, offsets, oldest) => {
    const values = offsets.map(([offset, line]) => [
      typeof offset === 'string' ? `${FROM + Number(offset)}000000` : offset,
      line
    ])
    const group = rangeAnswer({
      labels: LABELS,
      values: [[`${FROM + Number(oldest)}000000`, 'last']]
    })
    const { service } = create({}, answerOf(values), group)

    const page = await service.queryEntries({ from: FROM, to: TO, limit: 2 })

    expect(page.nextCursor).toBe(`${FROM + Number(oldest)}000000:1`)
  })

  it('fails on a full answer that leaves no entry to continue from', async () => {
    const at = `${FROM + 1}000000`
    const { service } = create(
      {},
      answerOf([
        [at, null],
        [at, null],
        [at, null]
      ])
    )

    await expect(
      codeOf(service.queryEntries({ from: FROM, to: TO, limit: 2 }))
    ).resolves.toMatchObject({ code: 'logger.store_unavailable' })
  })

  // An instant holds too many entries to page through, whether or not all of them can be read.
  it('counts unreadable rows against the entries one instant may hold', async () => {
    const at = `${FROM + 1}000000`
    const first = rangeAnswer({
      labels: LABELS,
      values: [
        [at, 'b'],
        [at, 'a']
      ]
    })
    const group = answerOf([
      [at, 'b'],
      [at, 'a'],
      [at, null]
    ])
    const { service } = create({ maxLimit: 1 }, first, group)

    await expect(
      codeOf(service.queryEntries({ from: FROM, to: TO, limit: 1 }))
    ).resolves.toMatchObject({ code: 'logger.limit_exceeded' })
  })

  it('warns with the number of unreadable rows, and not for a sound answer', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const at = `${FROM + 1}000000`
    const sound = create({}, answerOf([[at, 'a']]))
    const broken = create(
      {},
      answerOf([
        [at, 'a'],
        [at, null],
        [1, 'b']
      ])
    )

    await sound.service.queryEntries({ from: FROM, to: TO })
    expect(warn).not.toHaveBeenCalled()

    const page = await broken.service.queryEntries({ from: FROM, to: TO })

    expect(page.entries).toHaveLength(1)
    expect(page.nextCursor).toBeNull()
    expect(warn.mock.calls).toEqual([['LOG_QUERY_ROWS_DROPPED count=2']])
    warn.mockRestore()
  })
})
