/**
 * Pins the details of the log query service a caller or the store can observe: the exact requests,
 * the edges of the limits and the bodies of the errors.
 *
 * Layer: server, tests. The admin subpath.
 */
import { resolveAdminOptions } from '../config/resolve-admin-options'
import type { BymaxLoggerAdminModuleOptions } from '../interfaces/admin-options.interface'
import type { LogCountParams } from '../types/log-query.types'
import { fakeStore, rangeAnswer } from '../test-support'
import { LogQueryService } from './log-query.service'

const FROM = Date.UTC(2026, 11, 1, 0, 0, 0)
const TO = FROM + 60 * 60 * 1000
const LABELS = { service_name: 'api', level: 'info' }
const at = (offset: number): string => `${FROM + offset}000000`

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

async function bodyOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return (error as { getResponse(): unknown }).getResponse()
  }
  return undefined
}

describe('LogQueryService error bodies', () => {
  // Protects the public text of a refused parameter, which a host forwards as it is.
  it('names the invalid parameter with its own message', async () => {
    const { service } = create({}, rangeAnswer())

    const body = await bodyOf(service.queryEntries({ from: FROM, to: TO, limit: 0 }))

    expect(body).toStrictEqual({
      code: 'logger.invalid_query',
      message: 'The log query is not valid.',
      details: { parameter: 'limit' }
    })
  })

  // Protects the public text of a parameter past its bound.
  it('names the parameter past a limit with its own message', async () => {
    const { service } = create({}, rangeAnswer())

    const body = await bodyOf(service.queryEntries({ from: FROM, to: TO, limit: 501 }))

    expect(body).toStrictEqual({
      code: 'logger.limit_exceeded',
      message: 'The log query is past a limit.',
      details: { parameter: 'limit' }
    })
  })

  // Protects the body shape: an error with no parameter has no `details` member at all.
  it('leaves details out of a body that has none', async () => {
    const { service } = create({}, { refuse: 500 })

    const body = await bodyOf(service.queryEntries({ from: FROM, to: TO }))

    expect(body).toStrictEqual({
      code: 'logger.store_unavailable',
      message: 'The log store could not answer.'
    })
  })
})

describe('LogQueryService limits', () => {
  // Protects the default page size: one hundred entries, plus the one that tells of a next page.
  it.each([
    ['the default when the bound is larger', {}, '101'],
    ['the bound when it is below the default', { maxLimit: 10 }, '11']
  ])('asks for %s', async (_name, options, asked) => {
    const { service, seen } = create(options, rangeAnswer())

    await service.queryEntries({ from: FROM, to: TO })

    expect(seen[0]?.url.searchParams.get('limit')).toBe(asked)
  })

  // Protects the lower edge of the limit: one entry is a valid page.
  it('accepts a limit of one', async () => {
    const { service, seen } = create({}, rangeAnswer())

    await service.queryEntries({ from: FROM, to: TO, limit: 1 })

    expect(seen[0]?.url.searchParams.get('limit')).toBe('2')
  })

  // Protects the refusal of a limit that only looks like a number.
  it('refuses a limit given as text', async () => {
    const { service, seen } = create({}, rangeAnswer())

    const body = await bodyOf(
      service.queryEntries({ from: FROM, to: TO, limit: '5' as unknown as number })
    )

    expect(body).toMatchObject({ code: 'logger.invalid_query', details: { parameter: 'limit' } })
    expect(seen).toHaveLength(0)
  })

  // Protects the exact edge of the cursor: twice the bound is readable, one more is refused unsent.
  it('reads a cursor that passed over twice the bound and refuses the next one', async () => {
    const { service, seen } = create({ maxLimit: 2 }, rangeAnswer())

    await service.queryEntries({ from: FROM, to: TO, cursor: `${at(0)}:4` })
    const body = await bodyOf(service.queryEntries({ from: FROM, to: TO, cursor: `${at(0)}:5` }))

    expect(body).toMatchObject({
      code: 'logger.limit_exceeded',
      details: { parameter: 'cursor' }
    })
    expect(seen).toHaveLength(1)
  })
})

describe('LogQueryService reading of the oldest timestamp', () => {
  // Protects the store from a second read the page does not need.
  it('reads once when the page stops above the oldest timestamp', async () => {
    const { service, seen } = create(
      {},
      rangeAnswer({
        labels: LABELS,
        values: [
          [at(30), 'c'],
          [at(20), 'b'],
          [at(10), 'a']
        ]
      })
    )

    await service.queryEntries({ from: FROM, to: TO, limit: 2 })

    expect(seen).toHaveLength(1)
  })

  // Protects the newer entries of a page while its oldest timestamp is read again whole.
  it('keeps the newer entries when it completes the oldest timestamp', async () => {
    const oldest: [string, string][] = [
      [at(10), 'x'],
      [at(10), 'y']
    ]
    const { service, seen } = create(
      {},
      rangeAnswer({ labels: LABELS, values: [[at(20), 'new'], ...oldest] }),
      rangeAnswer({ labels: LABELS, values: oldest })
    )

    const page = await service.queryEntries({ from: FROM, to: TO, limit: 2 })

    expect(page.entries.map((entry) => entry.msg)).toEqual(['new', 'x'])
    expect(seen).toHaveLength(2)
  })
})

describe('LogQueryService requests of the other reads', () => {
  // Protects the count by level from a level filter that reaches it from an untyped caller.
  it('counts every level even when the caller passes levels', async () => {
    const { service, seen } = create({}, { data: { result: [] } })
    const params = { from: FROM, to: TO, levels: ['error'] }

    await service.countByLevel(params as LogCountParams)

    expect(seen[0]?.url.searchParams.get('query')).toBe(
      'sum by (level) (count_over_time({service_name=~".+"} [3600000ms]))'
    )
  })

  // Protects the window of the two label reads and the query that collects the class names.
  it('lists facets with the window on each read and the class name query over its length', async () => {
    const { service, seen } = create(
      { selector: { service_name: 'a' } },
      { status: 'success' },
      { status: 'success' },
      { data: { result: [] } }
    )

    await service.listFacets({ from: FROM, to: TO })

    for (const request of seen.slice(0, 2)) {
      expect(request.url.searchParams.get('start')).toBe(at(0))
      expect(request.url.searchParams.get('end')).toBe(`${TO}000000`)
    }
    expect(seen[2]?.url.searchParams.get('query')).toBe(
      'sum by (q_error, q_err) (count_over_time({service_name="a"} ' +
        '| json q_error="[\\"error.type\\"]", q_err="err.type" | __error__="" ' +
        '| q_error!="" or q_err!="" [3600000ms]))'
    )
  })

  // Protects the readiness probe as a cheap read: the last minute only.
  it('probes the labels of the last minute', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(FROM)
    const { service, seen } = create({}, { status: 'success' })

    await service.describeConfig()

    expect(Object.fromEntries(seen[0]?.url.searchParams ?? [])).toEqual({
      start: `${FROM - 60_000}000000`,
      end: `${FROM}000000`
    })
  })
})
