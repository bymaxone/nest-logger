/**
 * How the browser reporter sends: its timer, its batches bounded by bytes, its beacon on a hidden
 * page, its backoff, and what it leaves behind when it stops.
 *
 * Layer: shared, tests. The page is a fake and the clock is fake.
 */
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

const vital = (reporter: BrowserReporter, value = 1): void =>
  reporter.reportWebVital({ name: 'LCP', value })

const answer = (status: number, headers: Record<string, string> = {}): Response =>
  new Response(null, { status, headers })

function bytes(text: string): number {
  return new TextEncoder().encode(text).length
}

beforeEach(() => {
  page = new FakePage()
  jest.useFakeTimers()
  page.install()
})

afterEach(() => {
  reporters.forEach((reporter) => reporter.stop())
  reporters = []
  page.uninstall()
  jest.useRealTimers()
})

describe('the request', () => {
  it('posts JSON to the endpoint on this origin, kept alive past the page', async () => {
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    expect(page.fetch).toHaveBeenCalledWith('/api/ingest', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: expect.any(String),
      keepalive: true,
      credentials: 'same-origin'
    })
  })
})

describe('the limits of the queue', () => {
  const names = ['maxQueue', 'maxBatch', 'maxBodyBytes'] as const
  const refused = [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, Number.MAX_SAFE_INTEGER + 1]
  const accepted = [1, Number.MAX_SAFE_INTEGER]
  const pairs = (values: number[]): (readonly [(typeof names)[number], number])[] =>
    names.flatMap((name) => values.map((value) => [name, value] as const))

  // A limit that is not a positive safe integer would leave the queue unbounded, send empty
  // batches without end, or freeze the page on hide, so it is refused at construction.
  it.each(pairs(refused))('refuses a %s of %p when the reporter is created', (name, value) => {
    expect(() => make({ [name]: value })).toThrow(
      new TypeError(`createBrowserReporter: invalid ${name}`)
    )
  })

  it.each(pairs(accepted))('accepts a %s of %p', (name, value) => {
    expect(() => make({ [name]: value })).not.toThrow()
  })
})

describe('the timer', () => {
  it('sends a queued report after flushIntervalMs, 5000 by default', async () => {
    const reporter = make()
    vital(reporter)
    await jest.advanceTimersByTimeAsync(4999)
    expect(page.fetch).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    expect(page.fetch).toHaveBeenCalledTimes(1)
  })

  it('takes the interval from the options', async () => {
    const reporter = make({ flushIntervalMs: 100 })
    vital(reporter)
    await jest.advanceTimersByTimeAsync(100)
    expect(page.fetch).toHaveBeenCalledTimes(1)
  })

  it.each([[0], [-1], [Number.NaN], [Number.POSITIVE_INFINITY], [2 ** 31]])(
    'refuses a flushIntervalMs of %p when the reporter is created',
    (value) => {
      expect(() => make({ flushIntervalMs: value })).toThrow(
        new TypeError('createBrowserReporter: invalid flushIntervalMs')
      )
    }
  )

  it.each([[1], [2 ** 31 - 1]])('accepts a flushIntervalMs of %p', (value) => {
    const reporter = make({ flushIntervalMs: value })
    vital(reporter)
    expect(jest.getTimerCount()).toBe(1)
  })

  it('arms one timer for many reports and none once the queue is empty', async () => {
    const reporter = make()
    vital(reporter)
    vital(reporter)
    vital(reporter)
    expect(jest.getTimerCount()).toBe(1)
    await jest.advanceTimersByTimeAsync(5000)
    expect(page.sent()[0]!.reports).toHaveLength(3)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('sends at once when maxBatch is reached, 20 by default', async () => {
    const reporter = make()
    for (let at = 0; at < 19; at += 1) vital(reporter)
    expect(page.fetch).not.toHaveBeenCalled()
    vital(reporter)
    await jest.advanceTimersByTimeAsync(0)
    expect(page.sent()[0]!.reports).toHaveLength(20)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('takes maxBatch from the options', async () => {
    const reporter = make({ maxBatch: 2 })
    vital(reporter)
    vital(reporter)
    await jest.advanceTimersByTimeAsync(0)
    expect(page.fetch).toHaveBeenCalledTimes(1)
  })

  it('keeps one request in flight and sends the rest after it', async () => {
    let finish: (response: Response) => void = () => undefined
    page.fetch.mockImplementationOnce(() => new Promise<Response>((resolve) => (finish = resolve)))
    const reporter = make({ maxBatch: 1 })
    vital(reporter, 1)
    vital(reporter, 2)
    vital(reporter, 3)
    await reporter.flush()
    expect(page.fetch).toHaveBeenCalledTimes(1)
    finish(answer(204))
    await jest.advanceTimersByTimeAsync(0)
    expect(page.fetch).toHaveBeenCalledTimes(3)
    expect(page.sent().map((body) => body.reports.length)).toEqual([1, 1, 1])
  })
})

describe('a batch bounded by bytes', () => {
  const longStack = (): Error => {
    const error = new Error('x'.repeat(1000))
    error.stack = Array.from(
      { length: 50 },
      (_, at) => `at fn${at} (${'u'.repeat(160)}.js:1:1)`
    ).join('\n')
    return error
  }

  it('splits twenty long stacks into requests under maxBodyBytes, every report once', async () => {
    const reporter = make({ maxBatch: 100, maxQueue: 100 })
    for (let at = 0; at < 20; at += 1) reporter.reportError(longStack(), { requestId: `r${at}` })
    await reporter.flush()
    const bodies = page.fetch.mock.calls.map(([, init]) => init.body as string)
    expect(bodies.length).toBeGreaterThan(2)
    for (const body of bodies) expect(bytes(body)).toBeLessThanOrEqual(60_000)
    const ids = page.sent().flatMap((body) => body.reports.map((report) => report['requestId']))
    expect(ids).toEqual(Array.from({ length: 20 }, (_, at) => `r${at}`))
  })

  it('counts bytes, not characters', async () => {
    const reporter = make({ maxBatch: 100, maxQueue: 100, maxBodyBytes: 3000 })
    for (let at = 0; at < 10; at += 1) reporter.reportError({ name: 'E', message: 'é'.repeat(500) })
    await reporter.flush()
    for (const [, init] of page.fetch.mock.calls)
      expect(bytes(init.body as string)).toBeLessThanOrEqual(3000)
    expect(page.sent().flatMap((body) => body.reports)).toHaveLength(10)
  })

  it('sends a report that is over the bound on its own rather than never', async () => {
    const reporter = make({ maxBodyBytes: 100 })
    vital(reporter, 1)
    vital(reporter, 2)
    await reporter.flush()
    expect(page.sent().map((body) => body.reports.length)).toEqual([1, 1])
  })

  it('fits a body of exactly maxBodyBytes and splits one byte under', async () => {
    const probe = make()
    for (let at = 0; at < 4; at++) vital(probe)
    await probe.flush()
    const exact = bytes(page.fetch.mock.calls[0]![1].body as string)
    page.fetch.mockClear()
    const fits = make({ maxBodyBytes: exact })
    for (let at = 0; at < 4; at++) vital(fits)
    await fits.flush()
    expect(page.sent().map((request) => request.reports.length)).toEqual([4])
    page.fetch.mockClear()
    const splits = make({ maxBodyBytes: exact - 1 })
    for (let at = 0; at < 4; at++) vital(splits)
    await splits.flush()
    expect(page.sent().map((request) => request.reports.length)).toEqual([3, 1])
  })
})

describe('a failed request', () => {
  it.each([[429], [500], [503]])(
    'retries after a %s, with its reports kept in order',
    async (status) => {
      page.fetch.mockResolvedValueOnce(answer(status))
      const reporter = make()
      vital(reporter, 1)
      vital(reporter, 2)
      await reporter.flush()
      expect(page.fetch).toHaveBeenCalledTimes(1)
      await jest.advanceTimersByTimeAsync(2000)
      expect(page.fetch).toHaveBeenCalledTimes(2)
      expect(page.sent()[1]!.reports.map((report) => report['value'])).toEqual([1, 2])
    }
  )

  it('retries after the network fails', async () => {
    page.fetch.mockRejectedValueOnce(new TypeError('offline'))
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    await jest.advanceTimersByTimeAsync(2000)
    expect(page.fetch).toHaveBeenCalledTimes(2)
  })

  it.each([[400], [403], [413], [415]])(
    'drops the batch of a %s and never resends it',
    async (status) => {
      page.fetch.mockResolvedValueOnce(answer(status))
      const reporter = make()
      vital(reporter)
      await reporter.flush()
      await jest.advanceTimersByTimeAsync(600_000)
      expect(page.fetch).toHaveBeenCalledTimes(1)
      expect(jest.getTimerCount()).toBe(0)
    }
  )

  it('waits at least as long as Retry-After says when that is longer', async () => {
    page.fetch.mockResolvedValueOnce(answer(429, { 'retry-after': '120' }))
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    await jest.advanceTimersByTimeAsync(119_999)
    expect(page.fetch).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(page.fetch).toHaveBeenCalledTimes(2)
  })

  it('waits until the date a Retry-After in the HTTP-date form names', async () => {
    jest.setSystemTime(new Date('2026-12-15T12:00:00Z'))
    page.fetch.mockResolvedValueOnce(
      answer(429, { 'retry-after': new Date('2026-12-15T12:02:00Z').toUTCString() })
    )
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    await jest.advanceTimersByTimeAsync(119_999)
    expect(page.fetch).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(page.fetch).toHaveBeenCalledTimes(2)
  })

  it('does not wait for a Retry-After date that has passed', async () => {
    jest.setSystemTime(new Date('2026-12-15T12:00:00Z'))
    page.fetch.mockResolvedValueOnce(
      answer(429, { 'retry-after': new Date('2026-12-15T11:00:00Z').toUTCString() })
    )
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    await jest.advanceTimersByTimeAsync(2000)
    expect(page.fetch).toHaveBeenCalledTimes(2)
  })

  it('keeps the wait of a 429 when a report was queued while the request was in flight', async () => {
    let settle: (response: Response) => void = () => undefined
    page.fetch.mockImplementationOnce(() => new Promise<Response>((resolve) => (settle = resolve)))
    const reporter = make()
    vital(reporter)
    const sent = reporter.flush()
    vital(reporter)
    settle(answer(429, { 'retry-after': '60' }))
    await sent
    await jest.advanceTimersByTimeAsync(59_999)
    expect(page.fetch).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(page.fetch).toHaveBeenCalledTimes(2)
  })

  it('does not resend after stop when the request in flight fails', async () => {
    let settle: (response: Response) => void = () => undefined
    page.fetch.mockImplementationOnce(() => new Promise<Response>((resolve) => (settle = resolve)))
    const reporter = make()
    vital(reporter)
    const sent = reporter.flush()
    reporter.stop()
    settle(answer(503))
    await sent
    await jest.advanceTimersByTimeAsync(600_000)
    expect(page.fetch).toHaveBeenCalledTimes(1)
    expect(jest.getTimerCount()).toBe(0)
  })

  it.each([['soon'], ['']])('ignores a Retry-After of %j', async (value) => {
    page.fetch.mockResolvedValueOnce(answer(429, { 'retry-after': value }))
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    await jest.advanceTimersByTimeAsync(2000)
    expect(page.fetch).toHaveBeenCalledTimes(2)
  })

  it.each([['Infinity'], ['-Infinity'], ['1e999'], ['-5']])(
    'treats a Retry-After of %j as none: the jitter alone, 1 to 2 s after the first failure',
    async (value) => {
      page.fetch.mockResolvedValueOnce(answer(429, { 'retry-after': value }))
      const reporter = make()
      vital(reporter)
      await reporter.flush()
      await jest.advanceTimersByTimeAsync(999)
      expect(page.fetch).toHaveBeenCalledTimes(1)
      await jest.advanceTimersByTimeAsync(1001)
      expect(page.fetch).toHaveBeenCalledTimes(2)
    }
  )

  describe('a Retry-After longer than the backoff ceiling', () => {
    const FIVE_MINUTES = 300_000
    const later = (date: string): string => new Date(date).toUTCString()

    it.each([
      ['300'],
      ['301'],
      ['2147483'],
      ['2147484'],
      ['999999999999'],
      [later('2027-03-01T00:00:00Z')],
      ['Fri, 31 Dec 9999 23:59:59 GMT']
    ])('waits five minutes for a Retry-After of %j, no less and no more', async (value) => {
      jest.setSystemTime(new Date('2026-12-15T12:00:00Z'))
      page.fetch.mockResolvedValueOnce(answer(429, { 'retry-after': value }))
      const reporter = make()
      vital(reporter)
      await reporter.flush()
      await jest.advanceTimersByTimeAsync(FIVE_MINUTES - 1)
      expect(page.fetch).toHaveBeenCalledTimes(1)
      await jest.advanceTimersByTimeAsync(1)
      expect(page.fetch).toHaveBeenCalledTimes(2)
    })
  })

  it('backs off with full jitter, 1 s to a ceiling that doubles up to 5 minutes', async () => {
    const random = jest.spyOn(Math, 'random').mockReturnValue(0.999999)
    page.fetch.mockResolvedValue(answer(503))
    const reporter = make()
    random.mockReturnValue(0)
    vital(reporter)
    random.mockReturnValue(0.999999)
    const waits: number[] = []
    await reporter.flush()
    for (let failure = 0; failure < 12; failure += 1) {
      const before = page.fetch.mock.calls.length
      let waited = 0
      while (page.fetch.mock.calls.length === before) {
        await jest.advanceTimersByTimeAsync(1000)
        waited += 1000
      }
      waits.push(waited)
    }
    expect(waits[0]).toBeLessThanOrEqual(3000)
    expect(waits[1]!).toBeGreaterThanOrEqual(1000)
    expect(Math.max(...waits)).toBeLessThanOrEqual(300_000)
    expect(waits.at(-1)).toBeGreaterThan(200_000)
  })

  it('never waits less than a second, whatever the draw', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0)
    page.fetch.mockResolvedValueOnce(answer(503))
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    await jest.advanceTimersByTimeAsync(999)
    expect(page.fetch).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(page.fetch).toHaveBeenCalledTimes(2)
  })

  it('starts the backoff over once a request succeeds', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.999999)
    page.fetch.mockResolvedValueOnce(answer(503)).mockResolvedValueOnce(answer(503))
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    await jest.advanceTimersByTimeAsync(10_000)
    expect(page.fetch).toHaveBeenCalledTimes(3)
    page.fetch.mockResolvedValueOnce(answer(503))
    vital(reporter)
    await reporter.flush()
    await jest.advanceTimersByTimeAsync(2000)
    expect(page.fetch).toHaveBeenCalledTimes(5)
  })

  it('does not send early when a full batch arrives during a backoff', async () => {
    page.fetch.mockResolvedValueOnce(answer(503))
    const reporter = make({ maxBatch: 2 })
    vital(reporter)
    vital(reporter)
    await jest.advanceTimersByTimeAsync(0)
    expect(page.fetch).toHaveBeenCalledTimes(1)
    vital(reporter)
    vital(reporter)
    await jest.advanceTimersByTimeAsync(0)
    expect(page.fetch).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(5000)
    expect(page.fetch.mock.calls.length).toBeGreaterThan(1)
  })

  it('flush does nothing during a backoff', async () => {
    page.fetch.mockResolvedValueOnce(answer(503))
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    await reporter.flush()
    expect(page.fetch).toHaveBeenCalledTimes(1)
  })

  it('drops the oldest when a retry brings the queue past maxQueue', async () => {
    page.fetch.mockResolvedValueOnce(answer(503))
    const reporter = make({ maxQueue: 3, maxBatch: 2 })
    vital(reporter, 1)
    vital(reporter, 2)
    await jest.advanceTimersByTimeAsync(0)
    vital(reporter, 3)
    vital(reporter, 4)
    await jest.advanceTimersByTimeAsync(10_000)
    expect(
      page
        .sent()
        .slice(1)
        .flatMap((body) => body.reports.map((report) => report['value']))
    ).toEqual([2, 3, 4])
  })

  it('says nothing about its own failure', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    page.fetch.mockRejectedValue(new Error('down'))
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    await jest.advanceTimersByTimeAsync(600_000)
    expect(log).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    expect(
      page.sent().every((body) => body.reports.every((report) => report['kind'] === 'web_vital'))
    ).toBe(true)
  })
})

describe('a hidden page', () => {
  it('sends the whole queue as a beacon of plain text when the page is hidden', async () => {
    const reporter = make()
    vital(reporter, 1)
    vital(reporter, 2)
    page.visibility = 'hidden'
    page.emit('visibilitychange')
    expect(page.beacon).toHaveBeenCalledTimes(1)
    const [url, blob] = page.beacon.mock.calls[0]!
    expect(url).toBe('/api/ingest')
    expect(blob.type).toMatch(/^text\/plain;charset=utf-8$/i)
    const body = JSON.parse(await blob.text()) as { reports: unknown[] }
    expect(body.reports).toHaveLength(2)
    expect(page.fetch).not.toHaveBeenCalled()
    expect(jest.getTimerCount()).toBe(0)
  })

  it('keeps the wait a server asked for when the page is hidden, and sends when it ends', async () => {
    page.fetch.mockResolvedValueOnce(answer(429, { 'retry-after': '120' }))
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    page.visibility = 'hidden'
    page.emit('visibilitychange')
    page.emit('pagehide')
    expect(page.beacon).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(119_999)
    expect(page.fetch).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(page.fetch).toHaveBeenCalledTimes(2)
    expect(page.beacon).not.toHaveBeenCalled()
  })

  it('sends what a backoff of its own holds when the page is hidden', async () => {
    page.fetch.mockRejectedValueOnce(new TypeError('offline'))
    const reporter = make()
    vital(reporter, 7)
    await reporter.flush()
    page.visibility = 'hidden'
    page.emit('visibilitychange')
    expect(page.beacon).toHaveBeenCalledTimes(1)
    const body = JSON.parse(await page.beacon.mock.calls[0]![1].text()) as {
      reports: { value: number }[]
    }
    expect(body.reports.map((report) => report.value)).toEqual([7])
    expect(jest.getTimerCount()).toBe(0)
  })

  it('sends at the very moment a server wait ends, though the backoff timer is still pending', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.999999)
    page.fetch.mockResolvedValueOnce(answer(429, { 'retry-after': '1' }))
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    await jest.advanceTimersByTimeAsync(999)
    page.visibility = 'hidden'
    page.emit('visibilitychange')
    expect(page.beacon).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    page.emit('visibilitychange')
    expect(page.beacon).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when the page becomes visible', () => {
    const reporter = make()
    vital(reporter)
    page.visibility = 'visible'
    page.emit('visibilitychange')
    expect(page.beacon).not.toHaveBeenCalled()
  })

  it('sends on pagehide too', () => {
    const reporter = make()
    vital(reporter)
    page.emit('pagehide')
    expect(page.beacon).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when the queue is empty', () => {
    make()
    page.visibility = 'hidden'
    page.emit('visibilitychange')
    page.emit('pagehide')
    expect(page.beacon).not.toHaveBeenCalled()
  })

  it('splits what it sends by bytes as a request is, so each beacon fits the quota', async () => {
    const reporter = make({ maxBatch: 100, maxQueue: 100, maxBodyBytes: 3000 })
    for (let at = 0; at < 10; at += 1) reporter.reportError({ name: 'E', message: 'x'.repeat(900) })
    page.emit('pagehide')
    expect(page.beacon.mock.calls.length).toBeGreaterThan(2)
    for (const [, blob] of page.beacon.mock.calls) expect(blob.size).toBeLessThanOrEqual(3000)
  })

  it.each([
    ['answers false', () => page.beacon.mockReturnValueOnce(false)],
    [
      'throws',
      () =>
        page.beacon.mockImplementationOnce(() => {
          throw new Error('quota')
        })
    ]
  ])('falls back to a kept-alive request when sendBeacon %s', (_label, arrange) => {
    arrange()
    const reporter = make()
    vital(reporter)
    page.emit('pagehide')
    expect(page.fetch).toHaveBeenCalledTimes(1)
    expect(page.fetch.mock.calls[0]![1]).toMatchObject({ keepalive: true, method: 'POST' })
  })

  it('swallows the failure of the fallback', async () => {
    page.beacon.mockReturnValueOnce(false)
    page.fetch.mockRejectedValueOnce(new Error('down'))
    const reporter = make()
    vital(reporter)
    expect(() => page.emit('pagehide')).not.toThrow()
    await jest.advanceTimersByTimeAsync(0)
  })
})

describe('stop', () => {
  it('leaves no listener and no timer, and ignores what comes after', async () => {
    const reporter = make()
    const stopCapture = reporter.captureGlobalErrors()
    vital(reporter)
    expect(page.count()).toBeGreaterThan(0)
    expect(jest.getTimerCount()).toBe(1)
    reporter.stop()
    stopCapture()
    expect(page.count()).toBe(0)
    expect(jest.getTimerCount()).toBe(0)
    vital(reporter)
    reporter.reportError(new Error('x'))
    await reporter.flush()
    await jest.advanceTimersByTimeAsync(600_000)
    expect(page.fetch).not.toHaveBeenCalled()
    expect(jest.getTimerCount()).toBe(0)
  })

  it('may be called twice', () => {
    const reporter = make()
    reporter.stop()
    expect(() => reporter.stop()).not.toThrow()
  })

  it('cancels a pending retry', async () => {
    page.fetch.mockResolvedValueOnce(answer(503))
    const reporter = make()
    vital(reporter)
    await reporter.flush()
    reporter.stop()
    await jest.advanceTimersByTimeAsync(600_000)
    expect(page.fetch).toHaveBeenCalledTimes(1)
  })
})

describe('captureGlobalErrors', () => {
  it('reports an uncaught error as not handled', async () => {
    const reporter = make()
    reporter.captureGlobalErrors()
    page.emit('error', { error: new RangeError('bad'), message: 'ignored' })
    await reporter.flush()
    expect(page.sent()[0]!.reports[0]).toMatchObject({
      name: 'RangeError',
      message: 'bad',
      handled: false
    })
  })

  it('reports the message when an error event carries no error', async () => {
    const reporter = make()
    reporter.captureGlobalErrors()
    page.emit('error', { message: 'Script error.' })
    await reporter.flush()
    expect(page.sent()[0]!.reports[0]).toMatchObject({ message: 'Script error.', handled: false })
  })

  it('reports a rejection nobody handled', async () => {
    const reporter = make()
    reporter.captureGlobalErrors()
    page.emit('unhandledrejection', { reason: new Error('nope') })
    await reporter.flush()
    expect(page.sent()[0]!.reports[0]).toMatchObject({ message: 'nope', handled: false })
  })

  it('stops with the function it returns, and only its own listeners', () => {
    const reporter = make()
    const before = page.count()
    const stop = reporter.captureGlobalErrors()
    expect(page.count('error')).toBe(1)
    expect(page.count('unhandledrejection')).toBe(1)
    stop()
    expect(page.count()).toBe(before)
  })

  it('listens to nothing until it is asked', () => {
    make()
    expect(page.count('error')).toBe(0)
    expect(page.count('unhandledrejection')).toBe(0)
  })
})

describe('a page without a document', () => {
  it('still creates a reporter, with no listener', async () => {
    Reflect.deleteProperty(globalThis, 'document')
    const reporter = make()
    expect(page.count()).toBe(0)
    vital(reporter)
    await reporter.flush()
    expect(page.fetch).toHaveBeenCalledTimes(1)
  })
})
