/**
 * What the browser reporter builds from what a page tells it: options, report shapes, hostile
 * values, sampling and the queue.
 *
 * Layer: shared, tests. The page is a fake; the transport has its own spec.
 */
import { readBatch } from '../ingest/validation/validate-batch'
import { FakePage } from './__tests__/fake-page'
import { createBrowserReporter } from './reporter'
import type { BrowserReporter, BrowserReporterOptions } from './types'

let page = new FakePage()
let reporters: BrowserReporter[] = []

function make(extra: Partial<BrowserReporterOptions> = {}): BrowserReporter {
  const reporter = createBrowserReporter({
    endpoint: '/api/ingest',
    release: '1.2.3',
    getRoute: () => '/orders/:id',
    ...extra
  })
  reporters.push(reporter)
  return reporter
}

/** The reports of the one request a flush sends. */
async function reportsOf(reporter: BrowserReporter): Promise<Record<string, unknown>[]> {
  await reporter.flush()
  expect(page.fetch).toHaveBeenCalledTimes(1)
  return page.sent()[0]!.reports
}

beforeEach(() => {
  page = new FakePage()
  page.install()
})

afterEach(() => {
  reporters.forEach((reporter) => reporter.stop())
  reporters = []
  page.uninstall()
})

describe('createBrowserReporter options', () => {
  it.each([
    'https://evil.example/x',
    '//evil.example/x',
    '/\\evil.example',
    '',
    'api/ingest',
    '?x',
    '/\t/collector.example/ingest',
    '/\n/collector.example/ingest',
    '/\r/collector.example/ingest',
    '/a b',
    ' /x',
    '/\\host'
  ])('refuses the endpoint %j', (endpoint) => {
    expect(() => make({ endpoint })).toThrow(TypeError)
  })

  it('says what is invalid', () => {
    expect(() => make({ endpoint: '' })).toThrow(
      'createBrowserReporter: invalid endpoint, release or app'
    )
  })

  it.each(['', 'a b', 'x'.repeat(65), 'rel/ease', 'é'])('refuses the release %j', (release) => {
    expect(() => make({ release })).toThrow(TypeError)
  })

  it('refuses an app the release rule refuses and takes one it accepts', () => {
    expect(() => make({ app: 'a b' })).toThrow(TypeError)
    expect(() => make({ app: 'web.app+1_x-2' })).not.toThrow()
  })

  it('takes the longest release', () => {
    expect(() => make({ release: 'x'.repeat(64) })).not.toThrow()
  })

  it('sends the release and the app with every batch', async () => {
    const reporter = make({ app: 'shop' })
    reporter.reportWebVital({ name: 'LCP', value: 1 })
    await reporter.flush()
    expect(page.sent()[0]).toMatchObject({ v: 1, release: '1.2.3', app: 'shop' })
  })

  it('leaves the app out when there is none', async () => {
    const reporter = make()
    reporter.reportWebVital({ name: 'LCP', value: 1 })
    await reporter.flush()
    expect(Object.keys(page.sent()[0]!)).toEqual(['v', 'release', 'reports'])
  })
})

describe('reportError', () => {
  it('builds an error report from an Error', async () => {
    const reporter = make()
    const error = new TypeError('boom')
    reporter.reportError(error, { requestId: 'req-1', traceId: '0af7651916cd43dd8448eb211c80319c' })
    const [report] = await reportsOf(reporter)
    expect(report).toEqual({
      kind: 'error',
      occurredAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
      route: '/orders/:id',
      name: 'TypeError',
      message: 'boom',
      stack: error.stack,
      handled: true,
      requestId: 'req-1',
      traceId: '0af7651916cd43dd8448eb211c80319c'
    })
  })

  it('marks an error the code did not catch', async () => {
    const reporter = make()
    reporter.reportError(new Error('x'), { handled: false })
    expect((await reportsOf(reporter))[0]).toMatchObject({ handled: false })
  })

  it.each([[0], ['no'], [null], [1]])(
    'sends a boolean for handled, whatever the caller passed (%j)',
    async (handled) => {
      const reporter = make()
      // A caller outside the type system passes a number, a string or null; a single cast from
      // `number | string | null` to `boolean` is TS2352, so the cast goes through `unknown`.
      reporter.reportError(new Error('x'), { handled: handled as unknown as boolean })
      await reporter.flush()
      const batch = readBatch(page.sent()[0], 20)
      expect(batch?.reports[0]).toMatchObject({ handled: true })
    }
  )

  it('sends a correlation id on one line, with the controls out before it is scrubbed', async () => {
    const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl'
    const split = `${token.slice(0, 30)}\u0000${token.slice(30)}`
    const reporter = make()
    reporter.reportError(new Error('x'), { requestId: `a\nb ${split}` })
    await reporter.flush()
    expect(readBatch(page.sent()[0], 20)).toBeDefined()
    const { requestId } = page.sent()[0]!.reports[0] as { requestId: string }
    expect(requestId).toMatch(/^a b /)
    expect(requestId).not.toContain('eyJ')
  })

  it('keeps a correlation id of exactly 128 characters', async () => {
    const reporter = make()
    reporter.reportError(new Error('x'), { requestId: 'r'.repeat(128) })
    expect((await reportsOf(reporter))[0]).toMatchObject({ requestId: 'r'.repeat(128) })
  })

  it('drops a correlation id that is not a short string', async () => {
    const reporter = make()
    reporter.reportError(new Error('x'), {
      requestId: 'r'.repeat(129),
      traceId: 7 as unknown as string
    })
    const [report] = await reportsOf(reporter)
    expect(report).not.toHaveProperty('requestId')
    expect(report).not.toHaveProperty('traceId')
  })

  it.each([
    ['a string', 'plain', 'Error', 'plain'],
    ['a number', 42, 'Error', '42'],
    ['null', null, 'Error', ''],
    ['undefined', undefined, 'Error', ''],
    ['a symbol', Symbol('s'), 'Error', 'Symbol(s)'],
    ['an object', { name: 'Custom', message: 'm' }, 'Custom', 'm'],
    ['an object without a message', {}, 'Error', '[object Object]']
  ])('takes %s that is thrown', async (_label, thrown, name, message) => {
    const reporter = make()
    reporter.reportError(thrown)
    expect((await reportsOf(reporter))[0]).toMatchObject({ name, message })
  })

  it('reads a null name and a null stack as missing, not as the text "null"', async () => {
    const reporter = make()
    reporter.reportError({ name: null, message: 'm', stack: null })
    const [report] = await reportsOf(reporter)
    expect(report).toMatchObject({ name: 'Error', message: 'm' })
    expect(report).not.toHaveProperty('stack')
  })

  it('leaves the stack out of an error that has none', async () => {
    const reporter = make()
    reporter.reportError({ name: 'N', message: 'm' })
    expect((await reportsOf(reporter))[0]).not.toHaveProperty('stack')
  })

  it('scrubs, frees of controls and cuts the text it sends', async () => {
    const reporter = make()
    const error = new Error(`fail\n${'x'.repeat(2000)} Bearer secret https://a/p?t=1`)
    error.name = `N${'n'.repeat(300)}`
    error.stack = Array.from({ length: 80 }, () => `at f (https://a/b.js?k=v:1:2)`).join('\n')
    reporter.reportError(error)
    const [report] = await reportsOf(reporter)
    expect((report!['name'] as string).length).toBe(128)
    expect((report!['message'] as string).length).toBe(1024)
    expect(report!['message']).not.toContain('\n')
    expect((report!['stack'] as string).split('\n')).toHaveLength(50)
    expect(JSON.stringify(report)).not.toContain('k=v')
  })

  it('does not let a cut split a secret past its pattern', async () => {
    const reporter = make()
    reporter.reportError(new Error(`${'a'.repeat(1010)} Bearer ${'s'.repeat(40)}`))
    const [report] = await reportsOf(reporter)
    expect(report!['message']).not.toContain('sss')
  })
})

describe('reportError with a hostile value', () => {
  const hostile = (): Record<string, unknown> => {
    const bad = {}
    for (const key of ['name', 'message', 'stack']) {
      Object.defineProperty(bad, key, {
        get() {
          throw new Error('getter')
        }
      })
    }
    return bad
  }

  it.each([
    ['a throwing getter', hostile()],
    [
      'a throwing toString',
      {
        message: {
          toString() {
            throw new Error('toString')
          }
        }
      }
    ],
    [
      'a Proxy that throws on every read',
      new Proxy(
        {},
        {
          get() {
            throw new Error('proxy')
          }
        }
      )
    ]
  ])('survives %s and sends what it could read', async (_label, thrown) => {
    const reporter = make()
    expect(() => reporter.reportError(thrown)).not.toThrow()
    expect((await reportsOf(reporter))[0]).toMatchObject({ kind: 'error', name: 'Error' })
  })

  it('does not follow a cause that cycles', async () => {
    const reporter = make()
    const error = new Error('outer') as Error & { cause?: unknown }
    error.cause = error
    expect(() => reporter.reportError(error)).not.toThrow()
    expect((await reportsOf(reporter))[0]).toMatchObject({ message: 'outer' })
  })

  it('drops a report it cannot serialize and keeps the page running', async () => {
    const reporter = make({ getRoute: () => '/a' })
    jest.spyOn(JSON, 'stringify').mockImplementationOnce(() => {
      throw new Error('cannot')
    })
    expect(() => reporter.reportError(new Error('x'))).not.toThrow()
    await reporter.flush()
    expect(page.fetch).not.toHaveBeenCalled()
  })
})

describe('the route of a report', () => {
  it.each([
    ['/orders/:id?x=1#y', '/orders/:id'],
    ['orders', '/'],
    ['', '/'],
    ['/a\nb', '/a b'],
    [`/${'r'.repeat(400)}`, `/${'r'.repeat(255)}`],
    [`/a.b${'a'.repeat(300)}`, '/']
  ])('turns %j into %j', async (route, expected) => {
    const reporter = make({ getRoute: () => route })
    reporter.reportWebVital({ name: 'CLS', value: 0.1 })
    expect((await reportsOf(reporter))[0]).toMatchObject({ route: expected })
  })

  it('falls back to the root when getRoute throws', async () => {
    const throwing = make({
      getRoute: () => {
        throw new Error('router')
      }
    })
    throwing.reportWebVital({ name: 'CLS', value: 0.1 })
    expect((await reportsOf(throwing))[0]).toMatchObject({ route: '/' })
  })
})

describe('reportContractViolation', () => {
  const input = {
    method: 'POST' as const,
    endpoint: '/orders/:id',
    problem: 'missing_field' as const
  }

  it('builds a report from what it is given', async () => {
    const reporter = make()
    reporter.reportContractViolation({
      ...input,
      status: 200,
      pointer: '/data/0/id',
      expected: 'string',
      received: 'number',
      requestId: 'req-2'
    })
    expect((await reportsOf(reporter))[0]).toMatchObject({
      kind: 'contract_violation',
      method: 'POST',
      endpoint: '/orders/:id',
      problem: 'missing_field',
      status: 200,
      pointer: '/data/0/id',
      expected: 'string',
      received: 'number',
      requestId: 'req-2'
    })
  })

  it('takes every method and every problem the server takes', async () => {
    const reporter = make({ maxBatch: 100, maxQueue: 100 })
    const methods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE', 'CONNECT']
    const problems = ['missing_field', 'unexpected_type', 'unknown_code', 'unparseable', 'other']
    for (const method of methods) {
      reporter.reportContractViolation({ ...input, method: method as 'GET' })
    }
    for (const problem of problems) {
      reporter.reportContractViolation({ ...input, problem: problem as 'other' })
    }
    expect(await reportsOf(reporter)).toHaveLength(14)
  })

  it.each([
    ['a method the server refuses', { method: 'get' }],
    ['a problem the server refuses', { problem: 'weird' }],
    ['a pointer that is not one', { pointer: 'data/0' }],
    ['a pointer with a bad escape', { pointer: '/a~2' }],
    ['an endpoint that is empty after its query', { endpoint: '?only=query' }]
  ])('drops a report with %s', async (_label, change) => {
    const reporter = make()
    reporter.reportContractViolation({ ...input, ...change } as never)
    await reporter.flush()
    expect(page.fetch).not.toHaveBeenCalled()
  })

  it.each([[99], [600], [200.5], [Number.NaN]])('omits the status %s', async (status) => {
    const reporter = make()
    reporter.reportContractViolation({ ...input, status })
    expect((await reportsOf(reporter))[0]).not.toHaveProperty('status')
  })

  it('keeps the edges of the status range', async () => {
    const reporter = make()
    reporter.reportContractViolation({ ...input, status: 100 })
    reporter.reportContractViolation({ ...input, status: 599 })
    expect((await reportsOf(reporter)).map((report) => report['status'])).toEqual([100, 599])
  })

  it('cuts a pointer inside an escape to a valid pointer, so the batch is not refused for it', async () => {
    const reporter = make()
    reporter.reportContractViolation({ ...input, pointer: `/${'a'.repeat(254)}~0` })
    expect((await reportsOf(reporter))[0]).toMatchObject({ pointer: `/${'a'.repeat(254)}` })
  })

  it('leaves out a pointer the censor turns into a non-pointer, so the batch is not refused for it', async () => {
    const reporter = make()
    reporter.reportContractViolation({ ...input, pointer: `/a.b${'a'.repeat(300)}` })
    const [report] = await reportsOf(reporter)
    expect(report).toMatchObject({ kind: 'contract_violation' })
    expect(report).not.toHaveProperty('pointer')
  })

  it('keeps an escape inside a pointer that is not cut', async () => {
    const reporter = make()
    reporter.reportContractViolation({ ...input, pointer: '/a~0b/c~1d' })
    expect((await reportsOf(reporter))[0]).toMatchObject({ pointer: '/a~0b/c~1d' })
  })

  it.each([
    ['a token longer than the cut', `/eyJa.${'b'.repeat(400)}.c`, '/[REDACTED]'],
    ['a token past a long prefix', `/${'a'.repeat(300)}/eyJa.${'b'.repeat(400)}.c`, undefined],
    ['a token between escapes', '/x~0eyJa.b.c/y~1', '/x~0[REDACTED]~1']
  ])('censors %s in a pointer', async (_name, pointer, expected) => {
    const reporter = make()
    reporter.reportContractViolation({ ...input, pointer })
    const sent = (await reportsOf(reporter))[0]!.pointer as string
    expect(sent).not.toMatch(/eyJ/)
    expect(sent).toMatch(/^(\/([^/~]|~[01])*)*$/)
    if (expected !== undefined) expect(sent).toBe(expected)
  })

  it('drops the query of the endpoint and cuts the long parts', async () => {
    const reporter = make()
    reporter.reportContractViolation({
      ...input,
      endpoint: `/a?token=1`,
      expected: 'e'.repeat(100),
      received: 'r'.repeat(100),
      pointer: `/${'p'.repeat(300)}`
    })
    expect((await reportsOf(reporter))[0]).toMatchObject({
      endpoint: '/a',
      expected: 'e'.repeat(64),
      received: 'r'.repeat(64),
      pointer: `/${'p'.repeat(255)}`
    })
  })
})

describe('reportWebVital', () => {
  it('builds a report', async () => {
    const reporter = make()
    reporter.reportWebVital({ name: 'LCP', value: 1234.5, navigationType: 'reload' })
    expect((await reportsOf(reporter))[0]).toMatchObject({
      kind: 'web_vital',
      name: 'LCP',
      value: 1234.5,
      navigationType: 'reload'
    })
  })

  it.each([['navigate'], ['reload'], ['back_forward'], ['prerender'], ['restore']])(
    'takes the navigation type %s',
    async (navigationType) => {
      const reporter = make()
      reporter.reportWebVital({ name: 'FCP', value: 1, navigationType: navigationType as 'reload' })
      expect((await reportsOf(reporter))[0]).toMatchObject({ navigationType })
    }
  )

  it('omits a navigation type the server would refuse', async () => {
    const reporter = make()
    reporter.reportWebVital({ name: 'FCP', value: 1, navigationType: 'other' as 'reload' })
    expect((await reportsOf(reporter))[0]).not.toHaveProperty('navigationType')
  })

  it.each([
    ['NOPE', 1],
    ['LCP', -1],
    ['LCP', Number.NaN],
    ['LCP', Infinity],
    ['LCP', 600_001],
    ['LCP', '5'],
    ['LCP', true]
  ])('drops %s with value %s', async (name, value) => {
    const reporter = make()
    reporter.reportWebVital({ name: name as 'LCP', value: value as number })
    await reporter.flush()
    expect(page.fetch).not.toHaveBeenCalled()
  })

  it('keeps the edges of the value range', async () => {
    const reporter = make()
    reporter.reportWebVital({ name: 'CLS', value: 0 })
    reporter.reportWebVital({ name: 'CLS', value: 600_000 })
    expect((await reportsOf(reporter)).map((report) => report['value'])).toEqual([0, 600_000])
  })
})

describe('sampling', () => {
  it.each([
    [0, 0.0, 0],
    [0.5, 0.49, 1],
    [0.5, 0.5, 0],
    [1, 0.999, 1]
  ])('with rate %s and a draw of %s keeps %s', async (rate, draw, kept) => {
    jest.spyOn(Math, 'random').mockReturnValue(draw)
    const reporter = make({ sampleRates: { web_vital: rate } })
    reporter.reportWebVital({ name: 'LCP', value: 1 })
    await reporter.flush()
    expect(page.fetch).toHaveBeenCalledTimes(kept)
  })

  it('keeps every report of a kind it has no rate for', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.999)
    const reporter = make({ sampleRates: { error: 0 } })
    reporter.reportWebVital({ name: 'LCP', value: 1 })
    reporter.reportError(new Error('dropped'))
    expect(await reportsOf(reporter)).toHaveLength(1)
  })

  it('samples each kind on its own rate', async () => {
    const reporter = make({ sampleRates: { error: 0, contract_violation: 0 } })
    reporter.reportError(new Error('x'))
    reporter.reportContractViolation({ method: 'GET', endpoint: '/a', problem: 'other' })
    await reporter.flush()
    expect(page.fetch).not.toHaveBeenCalled()
  })
})

describe('the queue', () => {
  it('drops the oldest report once maxQueue is reached', async () => {
    const reporter = make({ maxQueue: 3, maxBatch: 10 })
    for (let value = 1; value <= 5; value += 1) reporter.reportWebVital({ name: 'CLS', value })
    expect((await reportsOf(reporter)).map((report) => report['value'])).toEqual([3, 4, 5])
  })

  it('holds nothing and sends nothing after a flush with an empty queue', async () => {
    const reporter = make()
    await reporter.flush()
    expect(page.fetch).not.toHaveBeenCalled()
  })

  it('never reads a cookie or touches storage', async () => {
    const reporter = make()
    reporter.reportError(new Error('x'))
    await reporter.flush()
    expect(page.cookieReads).toBe(0)
    expect(page.fetch.mock.calls[0]![1].headers).toEqual({ 'content-type': 'application/json' })
  })
})
