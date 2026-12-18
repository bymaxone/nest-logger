/**
 * Pins LokiDestination: stream labels, batching, bounded buffer, failure handling and shutdown flush.
 * Layer: server, tests. The loki subpath.
 */
import { getEventListeners } from 'node:events'

import { LokiDestination } from './loki.destination'

interface Pushed {
  streams: { stream: Record<string, string>; values: [string, string][] }[]
}

type Call = [string, { body: string; headers: Record<string, string>; signal: AbortSignal }]

function okFetch(): { fetch: jest.Mock<Promise<Response>, Call>; bodies: () => Pushed[] } {
  const fetch = jest.fn<Promise<Response>, Call>(async () => new Response(null, { status: 204 }))
  return {
    fetch,
    bodies: () => fetch.mock.calls.map((c) => JSON.parse(c[1].body) as Pushed)
  }
}

const line = (level: string, time = '2026-12-11T10:00:00.123Z', extra = ''): string =>
  `{"level":"${level}","time":"${time}","msg":"m${extra}"}\n`

// A shutdown that loops without yielding starves every timer, the test timeout included. The turns
// that wait for a push under way race a promise, so a cap on the races turns a spin there into a
// failure.
const race = Promise.race.bind(Promise)
let watchdog: jest.SpyInstance
beforeEach(() => {
  let races = 0
  watchdog = jest.spyOn(Promise, 'race').mockImplementation((values) => {
    races += 1
    if (races > 1000) throw new Error('the shutdown loop is spinning')
    return race(values)
  })
})
afterEach(() => {
  watchdog.mockRestore()
})

describe('LokiDestination', () => {
  let stdout: jest.SpyInstance
  beforeEach(() => {
    jest.useFakeTimers()
    stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true)
  })
  afterEach(() => {
    jest.useRealTimers()
    stdout.mockRestore()
  })

  it('pushes to /loki/api/v1/push with one stream per level and string nanosecond timestamps', async () => {
    const { fetch, bodies } = okFetch()
    const d = new LokiDestination({
      url: 'http://loki:3100',
      labels: { service: 'api', deployment: 'prod' },
      fetch
    })
    d.write(line('info'))
    d.write(line('error'))
    await d.onShutdown()
    expect(fetch.mock.calls[0]?.[0]).toBe('http://loki:3100/loki/api/v1/push')
    const streams = bodies()[0]!.streams
    expect(streams.map((s) => s.stream).sort((a, b) => a.level!.localeCompare(b.level!))).toEqual([
      { service_name: 'api', deployment_environment: 'prod', level: 'error' },
      { service_name: 'api', deployment_environment: 'prod', level: 'info' }
    ])
    expect(streams[0]!.values[0]![0]).toBe('1796983200123000000')
    expect(streams[0]!.values[0]![1]).toBe(line('info').trimEnd())
  })

  it('omits the deployment label when none is given and uses unknown/unparsed levels', async () => {
    const { fetch, bodies } = okFetch()
    const d = new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })
    d.write('{"time":"2026-12-11T10:00:00.000Z","msg":"x"}\n')
    d.write('not json\n')
    await d.onShutdown()
    const levels = bodies()[0]!
      .streams.map((s) => s.stream.level)
      .sort()
    expect(levels).toEqual(['unknown', 'unparsed'])
    expect(bodies()[0]!.streams[0]!.stream).not.toHaveProperty('deployment_environment')
  })

  it('sends the authorization header and nothing else secret', async () => {
    const { fetch } = okFetch()
    const d = new LokiDestination({
      url: 'http://loki:3100',
      authorization: 'Bearer s3cret',
      labels: { service: 'api' },
      fetch
    })
    d.write(line('info'))
    await d.onShutdown()
    const init = fetch.mock.calls[0]![1]
    expect(init.headers.authorization).toBe('Bearer s3cret')
    expect(init.headers['content-type']).toBe('application/json')
  })

  it('flushes when the batch size is reached and on the interval', async () => {
    const { fetch } = okFetch()
    const d = new LokiDestination({
      url: 'http://loki:3100',
      labels: { service: 'api' },
      batchSize: 2,
      flushIntervalMs: 5000,
      fetch
    })
    d.onInit()
    d.write(line('info'))
    expect(fetch).not.toHaveBeenCalled()
    d.write(line('info'))
    await Promise.resolve()
    expect(fetch).toHaveBeenCalledTimes(1)
    d.write(line('info'))
    await jest.advanceTimersByTimeAsync(5000)
    expect(fetch).toHaveBeenCalledTimes(2)
    await d.onShutdown()
  })

  it('does not hold the process open: the timer is unref’d', () => {
    const { fetch } = okFetch()
    const unref = jest.spyOn(global, 'setInterval')
    const d = new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })
    d.onInit()
    const timer = unref.mock.results[0]!.value as NodeJS.Timeout
    expect(timer.hasRef()).toBe(false)
    unref.mockRestore()
    return d.onShutdown()
  })

  it('drops over the buffer limit, counts it and reports once per outage on stdout', async () => {
    const fetch = jest.fn<Promise<Response>, Call>(async () => new Response(null, { status: 503 }))
    const d = new LokiDestination({
      url: 'http://loki:3100',
      labels: { service: 'api' },
      bufferLimit: 2,
      batchSize: 2,
      fetch
    })
    // The first two entries fill a batch and leave for Loki; the buffer overflows while it is away.
    for (let i = 0; i < 6; i++) d.write(line('info'))
    expect(d.droppedTotal()).toBe(2)
    const reports = stdout.mock.calls.filter((c) => String(c[0]).includes('LOGGER_LOKI_DROPPED'))
    expect(reports).toHaveLength(1)
    await d.onShutdown()
  })

  it('keeps a batch Loki could not take (5xx) and tries it once at shutdown, never throwing', async () => {
    const fetch = jest.fn<Promise<Response>, Call>(async () => new Response(null, { status: 503 }))
    const d = new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })
    d.write(line('info'))
    await expect(d.onShutdown()).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(d.queuedBytes()).toBe(Buffer.byteLength(line('info')))
    expect(d.droppedTotal()).toBe(0)
  })

  it('drops a batch Loki refused as invalid (4xx) instead of retrying it forever', async () => {
    const fetch = jest.fn<Promise<Response>, Call>(async () => new Response(null, { status: 400 }))
    const d = new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })
    d.write(line('info'))
    await d.onShutdown()
    expect(d.queuedBytes()).toBe(0)
    expect(d.droppedTotal()).toBe(1)
  })

  it('never throws when fetch rejects', async () => {
    const fetch = jest.fn<Promise<Response>, Call>(async () => {
      throw new Error('ECONNREFUSED')
    })
    const d = new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })
    d.write(line('info'))
    await expect(d.onShutdown()).resolves.toBeUndefined()
  })

  it('reports queued bytes', () => {
    const { fetch } = okFetch()
    const d = new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })
    d.write(line('info'))
    expect(d.queuedBytes()).toBe(Buffer.byteLength(line('info')))
  })

  it('keeps entries in arrival order within a stream', async () => {
    const { fetch, bodies } = okFetch()
    const d = new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })
    d.write(line('info', '2026-12-11T10:00:00.000Z', 'a'))
    d.write(line('info', '2026-12-11T10:00:00.000Z', 'b'))
    await d.onShutdown()
    expect(bodies()[0]!.streams[0]!.values.map((v) => v[1])).toEqual([
      line('info', '2026-12-11T10:00:00.000Z', 'a').trimEnd(),
      line('info', '2026-12-11T10:00:00.000Z', 'b').trimEnd()
    ])
  })

  it('rejects an invalid url at construction without echoing it', () => {
    expect(() => new LokiDestination({ url: 'nope', labels: { service: 'api' } })).toThrow(/url/)
    expect(() => new LokiDestination({ url: 'nope', labels: { service: 'api' } })).not.toThrow(
      /nope/
    )
  })

  it('rejects a url that is not http or https', () => {
    expect(() => new LokiDestination({ url: 'ftp://loki', labels: { service: 'api' } })).toThrow(
      /url/
    )
  })

  it('labels a JSON line that is not an object as unparsed and keeps it', async () => {
    const { fetch, bodies } = okFetch()
    const d = new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })
    d.write('[1,2]\n')
    d.write('null\n')
    d.write('"text"\n')
    await d.onShutdown()
    expect(bodies()[0]!.streams.map((s) => s.stream.level)).toEqual(['unparsed'])
    expect(bodies()[0]!.streams[0]!.values).toHaveLength(3)
  })

  it('uses unknown for an empty or non-text level and the clock for a missing or bad time', async () => {
    jest.setSystemTime(new Date('2026-12-12T00:00:00.000Z'))
    const { fetch, bodies } = okFetch()
    const d = new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })
    d.write('{"level":"","time":"nope"}\n')
    d.write('{"level":5}')
    await d.onShutdown()
    const [stream] = bodies()[0]!.streams
    expect(stream!.stream.level).toBe('unknown')
    expect(stream!.values.map((v) => v[0])).toEqual(['1797033600000000000', '1797033600000000000'])
    expect(stream!.values[1]![1]).toBe('{"level":5}')
  })

  it('retries a 429 and a 500 like an outage, and counts nothing as dropped', async () => {
    for (const status of [429, 500]) {
      const fetch = jest.fn<Promise<Response>, Call>(async () => new Response(null, { status }))
      const d = new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })
      d.write(line('info'))
      await d.onShutdown()
      expect(d.queuedBytes()).toBe(Buffer.byteLength(line('info')))
      expect(d.droppedTotal()).toBe(0)
    }
  })

  it('drops what no longer fits when a failed batch goes back over the buffer limit', async () => {
    let release: (r: Response) => void = () => undefined
    const fetch = jest.fn<Promise<Response>, Call>(
      () => new Promise<Response>((resolve) => (release = resolve))
    )
    const d = new LokiDestination({
      url: 'http://loki:3100',
      labels: { service: 'api' },
      batchSize: 2,
      bufferLimit: 3,
      fetch
    })
    d.write(line('info', undefined, 'a'))
    d.write(line('info', undefined, 'b'))
    d.write(line('info', undefined, 'c'))
    d.write(line('info', undefined, 'd'))
    release(new Response(null, { status: 503 }))
    await Promise.resolve()
    await jest.advanceTimersByTimeAsync(0)
    expect(d.droppedTotal()).toBe(1)
    expect(d.queuedBytes()).toBe(Buffer.byteLength(line('info', undefined, 'a')) * 3)
  })

  it('re-arms the outage report after a successful push', async () => {
    let status = 503
    const fetch = jest.fn<Promise<Response>, Call>(async () => new Response(null, { status }))
    const d = new LokiDestination({
      url: 'http://loki:3100',
      labels: { service: 'api' },
      bufferLimit: 1,
      batchSize: 1,
      fetch
    })
    const reports = () =>
      stdout.mock.calls.filter((c) => String(c[0]).includes('LOGGER_LOKI_DROPPED')).length
    // The first entry leaves for Loki as a batch of one; the buffer overflows while it is away.
    d.write(line('info'))
    d.write(line('info'))
    d.write(line('info'))
    expect(reports()).toBe(1)
    status = 204
    await d.onShutdown()
    d.write(line('info'))
    d.write(line('info'))
    d.write(line('info'))
    expect(reports()).toBe(2)
  })

  it('starts one timer however often onInit is called, and stops it at shutdown', async () => {
    const { fetch } = okFetch()
    const spy = jest.spyOn(global, 'setInterval')
    const d = new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })
    d.onInit()
    d.onInit()
    expect(spy).toHaveBeenCalledTimes(1)
    spy.mockRestore()
    await d.onShutdown()
    await d.onShutdown()
    expect(jest.getTimerCount()).toBe(0)
  })

  it('shares one push between concurrent flushes', async () => {
    const { fetch } = okFetch()
    const d = new LokiDestination({
      url: 'http://loki:3100',
      labels: { service: 'api' },
      batchSize: 1,
      fetch
    })
    d.write(line('info'))
    d.write(line('info'))
    await d.onShutdown()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(d.queuedBytes()).toBe(0)
  })

  it('does not wait past its deadline for a push already under way', async () => {
    const fetch = jest.fn<Promise<Response>, Call>(() => new Promise<Response>(() => undefined))
    const d = new LokiDestination({
      url: 'http://loki:3100',
      labels: { service: 'api' },
      batchSize: 1,
      shutdownTimeoutMs: 100,
      fetch
    })
    d.write(line('info'))
    d.write(line('info'))
    const done = d.onShutdown()
    await jest.advanceTimersByTimeAsync(150)
    await expect(done).resolves.toBeUndefined()
  })

  it('does nothing on a timer tick with nothing held', async () => {
    const { fetch } = okFetch()
    const d = new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })
    d.onInit()
    await jest.advanceTimersByTimeAsync(5000)
    expect(fetch).not.toHaveBeenCalled()
    await d.onShutdown()
  })

  it('stops the shutdown flush at its deadline', async () => {
    const fetch = jest.fn<Promise<Response>, Call>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = (init as unknown as { signal: AbortSignal }).signal
          signal.addEventListener('abort', () => reject(new Error('aborted')))
        })
    )
    const d = new LokiDestination({
      url: 'http://loki:3100',
      labels: { service: 'api' },
      shutdownTimeoutMs: 100,
      fetch
    })
    d.write(line('info'))
    const done = d.onShutdown()
    await jest.advanceTimersByTimeAsync(150)
    await expect(done).resolves.toBeUndefined()
    expect(d.queuedBytes()).toBe(Buffer.byteLength(line('info')))
  })

  it('carries the minimum level and sends with the global fetch when none is injected', async () => {
    const spy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
    const d = new LokiDestination({
      url: 'http://loki:3100/',
      labels: { service: 'api' },
      minLevel: 'warn'
    })
    expect(d.minLevel).toBe('warn')
    d.write(line('warn'))
    await d.onShutdown()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]![0]).toBe('http://loki:3100/loki/api/v1/push')
    spy.mockRestore()
  })

  const sent = (bodies: Pushed[]): string[] =>
    bodies.flatMap((b) => b.streams.flatMap((st) => st.values.map((v) => JSON.parse(v[1]).msg)))

  it('drops the oldest entry when the buffer is full and keeps the newest', async () => {
    // Scenario: during an outage what just happened is worth more than what happened first.
    const { fetch, bodies } = okFetch()
    const d = new LokiDestination({
      url: 'http://loki:3100',
      labels: { service: 'api' },
      bufferLimit: 2,
      batchSize: 2,
      fetch
    })
    // The first two entries fill a batch and leave for Loki; the buffer overflows while it is away.
    for (const extra of ['x', 'y', 'a', 'b', 'c', 'd']) d.write(line('info', undefined, extra))
    expect(d.queuedBytes()).toBe(Buffer.byteLength(line('info', undefined, 'a')) * 2)
    await d.onShutdown()
    expect(sent(bodies())).toEqual(['mx', 'my', 'mc', 'md'])
    expect(d.droppedTotal()).toBe(2)
  })

  it('drops the oldest of a failed batch when it goes back over the limit', async () => {
    let fail = true
    const fetch = jest.fn<Promise<Response>, Call>(
      async () => new Response(null, { status: fail ? 503 : 204 })
    )
    const d = new LokiDestination({
      url: 'http://loki:3100',
      labels: { service: 'api' },
      batchSize: 2,
      bufferLimit: 3,
      fetch
    })
    for (const extra of ['a', 'b', 'c', 'd']) d.write(line('info', undefined, extra))
    await jest.advanceTimersByTimeAsync(0)
    fail = false
    fetch.mockClear()
    await d.onShutdown()
    const bodies = fetch.mock.calls.map((c) => JSON.parse(c[1].body) as Pushed)
    expect(sent(bodies)).toEqual(['mb', 'mc', 'md'])
  })

  it.each(['flushIntervalMs', 'batchSize', 'bufferLimit', 'timeoutMs', 'shutdownTimeoutMs'])(
    'refuses a %s that is not a positive integer',
    (option) => {
      // Scenario: a bound of NaN or zero would leave the buffer unbounded or always empty.
      for (const value of [0, -1, 1.5, Number.NaN, Infinity, 2 ** 31]) {
        expect(
          () =>
            new LokiDestination({
              url: 'http://loki:3100',
              labels: { service: 'api' },
              [option]: value
            })
        ).toThrow(`LokiDestination option "${option}" must be a positive integer`)
      }
    }
  )

  const options = { url: 'http://loki:3100', labels: { service: 'api' } }
  const answering = (status: () => number): jest.Mock<Promise<Response>, Call> =>
    jest.fn<Promise<Response>, Call>(async () => new Response(null, { status: status() }))

  it('leaves the retry of a failed push to the flush interval', async () => {
    // Scenario: a Loki that is rate limiting or down must not be asked again for every new line.
    let status = 429
    const fetch = answering(() => status)
    const d = new LokiDestination({ ...options, batchSize: 2, flushIntervalMs: 1000, fetch })
    for (let i = 0; i < 20; i++) {
      d.write(line('info'))
      await jest.advanceTimersByTimeAsync(0)
    }
    expect(fetch).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1000)
    d.write(line('info'))
    await jest.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(2)
    status = 204
    await jest.advanceTimersByTimeAsync(1000)
    d.write(line('info'))
    await jest.advanceTimersByTimeAsync(0)
    d.write(line('info'))
    await jest.advanceTimersByTimeAsync(0)
    expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(4)
    await d.onShutdown()
  })

  it('does not follow a redirect and keeps the batch it answered', async () => {
    // Scenario: a followed redirect becomes a GET, and its 200 would count the entries as sent.
    const fetch = answering(() => 302)
    const d = new LokiDestination({ ...options, fetch })
    d.write(line('info'))
    await d.onShutdown()
    expect(fetch.mock.calls[0]![1]).toMatchObject({ redirect: 'manual' })
    expect(d.queuedBytes()).toBe(Buffer.byteLength(line('info')))
    expect(d.droppedTotal()).toBe(0)
  })

  it.each([
    'http://user@loki:3100',
    'http://:pw@loki:3100',
    'http://loki:3100?tenant=x',
    'http://loki:3100/#part'
  ])('refuses %s, which no push could be sent to', (url) => {
    // Scenario: fetch refuses user info, and a query or fragment would swallow the push path.
    expect(() => new LokiDestination({ ...options, url })).toThrow(
      'LokiDestination option "url" must not carry user info, a query or a fragment'
    )
  })

  it('keeps the path prefix of the url', async () => {
    const { fetch } = okFetch()
    const d = new LokiDestination({ ...options, url: 'http://gateway/tenant/loki//', fetch })
    d.write(line('info'))
    await d.onShutdown()
    expect(fetch.mock.calls[0]![0]).toBe('http://gateway/tenant/loki/loki/api/v1/push')
  })

  it('waits at shutdown for the push under way, and retries it when it fails', async () => {
    // Scenario: the only batch is already being sent when the application stops.
    let release: (r: Response) => void = () => undefined
    let calls = 0
    const fetch = jest.fn<Promise<Response>, Call>(() =>
      ++calls === 1
        ? new Promise<Response>((resolve) => (release = resolve))
        : Promise.resolve(new Response(null, { status: 204 }))
    )
    const d = new LokiDestination({ ...options, batchSize: 1, fetch })
    d.write(line('info'))
    let done = false
    const stopping = d.onShutdown().then(() => (done = true))
    await jest.advanceTimersByTimeAsync(0)
    expect(done).toBe(false)
    release(new Response(null, { status: 503 }))
    await stopping
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(d.queuedBytes()).toBe(0)
  })

  it('goes on flushing at shutdown while pushes succeed and entries keep arriving', async () => {
    let calls = 0
    const fetch = jest.fn<Promise<Response>, Call>(async () => {
      if (++calls === 1) d.write(line('info'))
      return new Response(null, { status: 204 })
    })
    const d = new LokiDestination({ ...options, fetch })
    d.write(line('info'))
    await d.onShutdown()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(d.queuedBytes()).toBe(0)
  })
})

describe('LokiDestination answers and labels', () => {
  const create = (
    fetch: jest.Mock<Promise<Response>, Call>
  ): InstanceType<typeof LokiDestination> =>
    new LokiDestination({ url: 'http://loki:3100', labels: { service: 'api' }, fetch })

  it('keeps a batch answered 408, to be sent again', async () => {
    const fetch = jest.fn<Promise<Response>, Call>(async () => new Response(null, { status: 408 }))
    const d = create(fetch)
    d.write(line('info'))
    await d.onShutdown()
    expect(d.queuedBytes()).toBe(Buffer.byteLength(line('info')))
    expect(d.droppedTotal()).toBe(0)
  })

  it('labels only the known levels; any other value becomes unknown', async () => {
    const { fetch, bodies } = okFetch()
    const d = create(fetch)
    const known = ['fatal', 'error', 'warn', 'info', 'debug', 'trace']
    for (const level of known) d.write(line(level))
    d.write(line('x'.repeat(5000)))
    d.write(line('INFO'))
    d.write('{"level":30,"msg":"n"}\n')
    await d.onShutdown()
    const streams = bodies()[0]!.streams
    expect(streams.map((s) => s.stream.level).sort()).toEqual([...known, 'unknown'].sort())
    expect(streams.find((s) => s.stream.level === 'unknown')!.values).toHaveLength(3)
  })

  it.each([200, 302, 400, 408, 503])('cancels the body of an answer %i', async (status) => {
    const cancel = jest.fn()
    const fetch = jest.fn<Promise<Response>, Call>(
      async () => new Response(new ReadableStream({ cancel }), { status })
    )
    const d = create(fetch)
    d.write(line('info'))
    await d.onShutdown()
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('counts the batch as sent when cancelling the body fails', async () => {
    const fetch = jest.fn<Promise<Response>, Call>(
      async () =>
        new Response(
          new ReadableStream({
            cancel(): never {
              throw new Error('cancel failed')
            }
          }),
          { status: 200 }
        )
    )
    const d = create(fetch)
    d.write(line('info'))
    await d.onShutdown()
    expect(d.queuedBytes()).toBe(0)
    expect(d.droppedTotal()).toBe(0)
  })
})

describe('LokiDestination with inputs of any size', () => {
  it('keeps a batch larger than a call can take arguments', async () => {
    const fetch = jest.fn<Promise<Response>, Call>(async () => new Response(null, { status: 503 }))
    const d = new LokiDestination({
      url: 'http://loki:3100',
      labels: { service: 'api' },
      batchSize: 200_000,
      bufferLimit: 200_000,
      fetch
    })
    const entry = '{"level":"info"}\n'
    for (let i = 0; i < 200_000; i += 1) d.write(entry)
    await expect(d.onShutdown()).resolves.toBeUndefined()
    expect(d.queuedBytes()).toBe(200_000 * entry.length)
    expect(d.droppedTotal()).toBe(0)
  })
})

describe('LokiDestination bounds and identity', () => {
  let stdout: jest.SpyInstance
  beforeEach(() => {
    jest.useFakeTimers()
    stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true)
  })
  afterEach(() => {
    jest.useRealTimers()
    stdout.mockRestore()
  })

  it('refuses a batch size above the buffer limit, naming both options', () => {
    // Scenario: the buffer drops the oldest entry before the batch is ever full, so the size trigger is dead.
    expect(
      () =>
        new LokiDestination({
          url: 'http://loki:3100',
          labels: { service: 'api' },
          batchSize: 11,
          bufferLimit: 10
        })
    ).toThrow('LokiDestination option "batchSize" (11) must not exceed option "bufferLimit" (10)')
    expect(
      () =>
        new LokiDestination({
          url: 'http://loki:3100',
          labels: { service: 'api' },
          bufferLimit: 50
        })
    ).toThrow('LokiDestination option "batchSize" (100) must not exceed option "bufferLimit" (50)')
  })

  it('takes a batch size equal to the buffer limit', () => {
    // Protects the inclusive bound: a full buffer is a full batch.
    expect(
      () =>
        new LokiDestination({
          url: 'http://loki:3100',
          labels: { service: 'api' },
          batchSize: 10,
          bufferLimit: 10
        })
    ).not.toThrow()
  })

  const options = { url: 'http://loki:3100', labels: { service: 'api' } }

  it('is named loki', () => {
    // Protects the name the registry reports and meta-logs carry for this sink.
    expect(new LokiDestination(options).name).toBe('loki')
  })

  it('accepts an https url and pushes to it', async () => {
    // Protects the TLS endpoint, the usual one outside a cluster, from being refused.
    const { fetch } = okFetch()
    const d = new LokiDestination({ ...options, url: 'https://logs.example.com', fetch })
    d.write(line('info'))
    await d.onShutdown()
    expect(fetch.mock.calls[0]![0]).toBe('https://logs.example.com/loki/api/v1/push')
  })

  it.each(['flushIntervalMs', 'batchSize', 'bufferLimit', 'timeoutMs', 'shutdownTimeoutMs'])(
    'accepts the longest delay a timer keeps as %s',
    (option) => {
      // Protects the inclusive upper bound: the largest value itself is still a valid one.
      const longest = 2 ** 31 - 1
      // A batch cannot be larger than the buffer, so the buffer takes the longest value with it.
      expect(
        () =>
          new LokiDestination({
            ...options,
            [option]: longest,
            ...(option === 'batchSize' ? { bufferLimit: longest } : {})
          })
      ).not.toThrow()
    }
  )

  it('words the drop report as one JSON warning with its log key', () => {
    // Protects the line an operator alerts on: its level, key and text.
    const d = new LokiDestination({
      ...options,
      bufferLimit: 1,
      batchSize: 1,
      fetch: okFetch().fetch
    })
    d.write(line('info'))
    d.write(line('info'))
    d.write(line('info'))
    expect(stdout.mock.calls.map((c) => String(c[0]))).toEqual([
      '{"level":"warn","logKey":"LOGGER_LOKI_DROPPED","msg":"Loki destination is dropping entries"}\n'
    ])
  })

  it('reports no drop when a failed batch fits back in the buffer', async () => {
    // Protects against a false data-loss warning on every outage that loses nothing.
    const fetch = jest.fn<Promise<Response>, Call>(async () => new Response(null, { status: 503 }))
    const d = new LokiDestination({ ...options, fetch })
    d.write(line('info'))
    await d.onShutdown()
    expect(stdout).not.toHaveBeenCalled()
  })

  it('leaves on the deadline signal even when the clock has not moved', async () => {
    // Protects the exit through the deadline timer while a push under way never settles.
    const fetch = jest.fn<Promise<Response>, Call>(() => new Promise<Response>(() => undefined))
    const d = new LokiDestination({ ...options, batchSize: 1, shutdownTimeoutMs: 20, fetch })
    d.write(line('info'))
    await expect(d.onShutdown()).resolves.toBeUndefined()
  })

  it('ends the shutdown flush on time when the injected fetch ignores the abort', async () => {
    // Protects application shutdown from a fetch that neither settles nor honors its signal.
    const fetch = jest.fn<Promise<Response>, Call>(() => new Promise<Response>(() => undefined))
    const d = new LokiDestination({ ...options, shutdownTimeoutMs: 20, fetch })
    d.write(line('info'))
    await expect(d.onShutdown()).resolves.toBeUndefined()
    expect(d.queuedBytes()).toBe(Buffer.byteLength(line('info')))
  }, 2000)

  it('frees the lane after timeoutMs when the injected fetch ignores the abort', async () => {
    // Protects later pushes: one hung request must not stop shipping for good.
    const fetch = jest.fn<Promise<Response>, Call>(() => new Promise<Response>(() => undefined))
    const d = new LokiDestination({ ...options, batchSize: 1, timeoutMs: 20, fetch })
    jest.useRealTimers()
    d.write(line('info'))
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(d.queuedBytes()).toBe(Buffer.byteLength(line('info')))
    d.write(line('info'))
    await d.onShutdown()
    expect(fetch.mock.calls.length).toBeGreaterThan(1)
  }, 2000)

  it('lets go of the signal of a push that was answered', async () => {
    // Protects the memory of the host: a listener left on the signal keeps the whole batch alive
    // until timeoutMs, outside the bound of the buffer.
    const { fetch } = okFetch()
    const d = new LokiDestination({ ...options, batchSize: 1, fetch })
    d.write(line('info'))
    await d.onShutdown()
    const signal = fetch.mock.calls[0]?.[1].signal as AbortSignal
    expect(getEventListeners(signal, 'abort')).toHaveLength(0)
  })

  it('stops at its deadline while each push succeeds and logs another entry', async () => {
    // Protects shutdown from a fetch that answers without I/O and logs through this destination:
    // the loop then never yields to the deadline timer, so the clock has to bound it.
    let calls = 0
    const fetch = jest.fn<Promise<Response>, Call>(async () => {
      jest.advanceTimersByTime(10)
      if (++calls < 50) d.write(line('info'))
      return new Response(null, { status: 204 })
    })
    const d = new LokiDestination({ ...options, shutdownTimeoutMs: 100, fetch })
    d.write(line('info'))
    await d.onShutdown()
    expect(fetch).toHaveBeenCalledTimes(10)
    expect(d.queuedBytes()).toBe(Buffer.byteLength(line('info')))
  })
})
