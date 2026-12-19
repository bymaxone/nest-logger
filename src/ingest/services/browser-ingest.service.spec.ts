/**
 * The behaviours of the browser report ingest, through the real logger into a destination that
 * keeps the bytes. The numbers in the test names are those of the feature's list of behaviours.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { prettyFactory } from 'pino-pretty'

import { LogContextService } from '@bymax-one/nest-logger'

import {
  batch,
  errorReport,
  harness,
  RELEASE,
  request,
  violationReport,
  vitalReport
} from '../__tests__/ingest.fixtures'
import type { Harness } from '../__tests__/ingest.fixtures'
import type { BymaxLoggerIngestModuleOptions } from '../interfaces/ingest-options.interface'
import type { IBrowserIngestLimiter } from '../interfaces/limiter.interface'

const ERROR = 'BROWSER_ERROR_REPORTED'
const VIOLATION = 'BROWSER_CONTRACT_VIOLATED'
const VITAL = 'BROWSER_VITAL_MEASURED'
const REFUSED = 'BROWSER_INGEST_REFUSED'
const NOW = Date.parse('2026-05-04T12:00:00.000Z')
const SECRET_KEY = 'a-client-key-secret-of-enough-bytes'

/** A compact JSON Web Token shape, built at run time so no scanner takes it for one. */
const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ1c2VyIn0', 'c2lnbmF0dXJlLXZhbHVl'].join('.')

let current: Harness | undefined

async function start(options: BymaxLoggerIngestModuleOptions = {}): Promise<Harness> {
  current = await harness({ sampleRates: { web_vital: 1 }, ...options })
  return current
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] })
})

afterEach(async () => {
  await current?.ref.close()
  current = undefined
  jest.useRealTimers()
})

/** Sends one report of each kind, and two errors, from the application `shop`. */
async function sendOneOfEach() {
  const started = await start()
  const violation = violationReport({
    status: 200,
    pointer: '/items/0',
    expected: 'string',
    received: 'null'
  })
  const reports = batch(
    errorReport(),
    errorReport({ handled: true, message: 'recovered' }),
    violation,
    vitalReport({ navigationType: 'reload' })
  )
  const result = await started.service.ingest(request({ ...reports, app: 'shop' }))
  return { ...started, result }
}

describe('who a report belongs to', () => {
  const scope = { requestId: 'r_1', tenantId: 'edge-tenant', userId: 'edge-user' }

  async function inScope(caller?: { userId: string; tenantId: string }) {
    const { ref, service, capture } = await start()
    const input = request(batch(errorReport()), caller === undefined ? {} : { caller })
    await ref.get(LogContextService, { strict: false }).run(scope, () => service.ingest(input))
    return capture
  }

  it('takes no user or tenant from the request context', async () => {
    const [entry] = (await inScope()).entries(ERROR)

    expect(entry).toMatchObject({ requestId: 'r_1' })
    expect(entry).not.toHaveProperty('tenantId')
    expect(entry).not.toHaveProperty('userId')
  })

  it('takes both from the caller', async () => {
    const [entry] = (await inScope({ userId: 'u_9', tenantId: 't_9' })).entries(ERROR)

    expect(entry).toMatchObject({ requestId: 'r_1', userId: 'u_9', tenantId: 't_9' })
  })

  it('warns of a refusal with no user or tenant either', async () => {
    const { ref, service, capture } = await start()
    const input = request('{')

    await ref.get(LogContextService, { strict: false }).run(scope, () => service.ingest(input))

    const [refusal] = capture.entries(REFUSED)
    expect(refusal).toMatchObject({ requestId: 'r_1' })
    expect(refusal).not.toHaveProperty('tenantId')
    expect(refusal).not.toHaveProperty('userId')
  })
})

describe('what an accepted batch becomes', () => {
  it('1: answers accepted and logs each error under its key and level', async () => {
    const { result, capture } = await sendOneOfEach()

    expect(result).toEqual({ outcome: 'accepted', accepted: 4, dropped: 0 })
    const [unhandled, handled] = capture.entries(ERROR)
    expect(unhandled).toMatchObject({
      level: 'error',
      msg: 'Browser error reported',
      browser: {
        release: RELEASE,
        app: 'shop',
        route: '/sign-in',
        userAgent: 'spec-agent',
        occurredAt: new Date(NOW).toISOString(),
        authenticated: false,
        name: 'TypeError',
        message: 'x is undefined',
        handled: false
      }
    })
    expect(handled).toMatchObject({ level: 'warn', browser: { handled: true } })
  })

  it('1: logs a contract violation and a vital under their keys and levels', async () => {
    const { capture } = await sendOneOfEach()

    expect(capture.entries(VIOLATION)).toEqual([
      expect.objectContaining({
        level: 'warn',
        msg: 'Browser reported a response outside its contract',
        browser: expect.objectContaining({
          method: 'GET',
          endpoint: '/api/orders/:id',
          problem: 'missing_field',
          status: 200,
          pointer: '/items/0',
          expected: 'string',
          received: 'null'
        })
      })
    ])
    expect(capture.entries(VITAL)).toEqual([
      expect.objectContaining({
        level: 'info',
        msg: 'Browser web vital measured',
        browser: expect.objectContaining({ name: 'LCP', value: 1200, navigationType: 'reload' })
      })
    ])
  })

  it('leaves out what a report does not carry, and records no stack of this process', async () => {
    const { service, capture } = await start()

    await service.ingest(
      request(batch(errorReport(), violationReport(), vitalReport()), {
        client: {
          ip: '203.0.113.7',
          userAgent: undefined,
          origin: undefined,
          secFetchSite: undefined,
          host: 'app.example'
        }
      })
    )

    const [error] = capture.entries(ERROR)
    expect(Object.keys(error?.['browser'] as object).sort()).toEqual([
      'authenticated',
      'handled',
      'message',
      'name',
      'occurredAt',
      'release',
      'route'
    ])
    expect(error).not.toHaveProperty(['err', 'stack'])
    expect(capture.bytes).not.toContain('report-writer')
    expect(capture.entries(VIOLATION)[0]?.['browser']).not.toHaveProperty('status')
    expect(capture.entries(VITAL)[0]?.['browser']).not.toHaveProperty('navigationType')
  })

  it('cuts the user agent to 256 characters', async () => {
    const { service, capture } = await start()
    const input = request(batch(errorReport()))

    await service.ingest({ ...input, client: { ...input.client, userAgent: 'a'.repeat(300) } })

    const browser = capture.entries(ERROR)[0]?.['browser'] as { userAgent: string }
    expect(browser.userAgent).toBe('a'.repeat(256))
  })

  it('13: takes the user and the tenant from the caller only', async () => {
    const { service, capture } = await start()

    await service.ingest(
      request(batch(errorReport(), violationReport(), vitalReport()), {
        caller: { userId: 'user-1', tenantId: 'tenant-1' }
      })
    )

    for (const key of [ERROR, VIOLATION, VITAL]) {
      expect(capture.entries(key)[0]).toMatchObject({
        userId: 'user-1',
        tenantId: 'tenant-1',
        browser: { authenticated: true }
      })
    }
  })

  it.each(['userId', 'tenantId'])('13: refuses a %s key in the body', async (field) => {
    const { service, capture } = await start()

    const atTop = await service.ingest(request({ ...batch(errorReport()), [field]: 'x' }))
    const inReport = await service.ingest(request(batch(errorReport({ [field]: 'x' }))))

    expect([atTop.outcome, inReport.outcome]).toEqual(['invalid', 'invalid'])
    expect(capture.entries(ERROR)).toEqual([])
  })

  it('14: carries a valid correlation identifier and drops an invalid one with the report kept', async () => {
    const { service, capture } = await start()
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'

    const result = await service.ingest(
      request(
        batch(
          errorReport({ requestId: 'req-1', traceId }),
          violationReport({ requestId: 'bad id\n', traceId: 'ABC' })
        )
      )
    )

    expect(result.accepted).toBe(2)
    expect(capture.entries(ERROR)[0]?.['browser']).toMatchObject({ requestId: 'req-1', traceId })
    const violation = capture.entries(VIOLATION)[0]?.['browser']
    expect(violation).not.toHaveProperty('requestId')
    expect(violation).not.toHaveProperty('traceId')
    expect(capture.entries(ERROR)[0]).not.toHaveProperty('requestId', 'req-1')
  })

  it('12: stores the stack as sent and says when it was cut', async () => {
    const { service, capture } = await start({ duplicateWindowSeconds: 0 })
    const short = 'TypeError: x\r\n    at run (https://app.example/a.js:1:2)'

    await service.ingest(
      request(
        batch(
          errorReport({ stack: short }),
          errorReport({ stack: Array<string>(60).fill('at f').join('\n') })
        )
      )
    )

    const [whole, cut] = capture.entries(ERROR).map((entry) => entry['browser'])
    expect(whole).toMatchObject({
      stack: 'TypeError: x\n    at run (https://app.example/a.js:1:2)'
    })
    expect(whole).not.toHaveProperty('stackTruncated')
    expect(cut).toMatchObject({ stackTruncated: true })
    expect((cut as { stack: string }).stack.split('\n')).toHaveLength(50)
  })

  it('9: cuts a stack to 8192 characters on the server', async () => {
    const { service, capture } = await start()

    await service.ingest(request(batch(errorReport({ stack: 'a'.repeat(9000) }))))

    const browser = capture.entries(ERROR)[0]?.['browser'] as { stack: string }
    expect(browser.stack).toHaveLength(8192)
    expect(browser).toMatchObject({ stackTruncated: true })
  })

  it.each([
    ['a query', 'https://app.example/reset?token=s3cr3t-value', 's3cr3t-value'],
    ['a fragment', 'https://app.example/cb#access_token=s3cr3t-value', 's3cr3t-value'],
    ['a JSON Web Token', `rejected ${JWT} by the server`, JWT.split('.')[2] ?? ''],
    ['a bearer credential', 'header was Bearer s3cr3t-value', 's3cr3t-value']
  ])('10: keeps %s out of the bytes a destination receives', async (_kind, text, secret) => {
    const { service, capture } = await start({ duplicateWindowSeconds: 0 })
    const path = `/x ${text}`

    const result = await service.ingest(
      request(
        batch(
          errorReport({ message: text, stack: `Error: ${text}\n    at run (${text})` }),
          violationReport({ endpoint: path, pointer: `/${text.replaceAll('/', '~1')}` })
        )
      )
    )

    expect(result.accepted).toBe(2)
    expect(capture.bytes).not.toContain(secret)
    const fields = capture.entries(ERROR)[0]?.['browser'] as Record<string, string>
    expect(fields['message']).toContain('[REDACTED]')
    expect(fields['message']).not.toContain(secret)
    expect(fields['stack']).not.toContain(secret)
    const violation = capture.entries(VIOLATION)[0]?.['browser'] as Record<string, string>
    expect(violation['endpoint']).not.toContain(secret)
    expect(violation['pointer']).not.toContain(secret)
  })

  it.each([
    ['a JSON Web Token', `/x/${JWT}`, JWT.split('.')[2] ?? ''],
    ['a bearer credential', '/x Bearer s3cr3t-value', 's3cr3t-value']
  ])('10: keeps %s in a route out of the bytes', async (_kind, route, secret) => {
    const { service, capture } = await start()

    const result = await service.ingest(request(batch(errorReport({ route }))))

    expect(result.accepted).toBe(1)
    expect(capture.bytes).toContain('[REDACTED]')
    expect(capture.bytes).not.toContain(secret)
  })

  it('11: removes line breaks, so a report adds no line to a text destination', async () => {
    const { service, capture } = await start({ duplicateWindowSeconds: 0 })
    const forged = 'x\n[12:00:00] INFO: forged\r  \u0085‮end'
    const pretty = prettyFactory({ colorize: false, sync: true })
    const lines = (): number[] =>
      capture.lines
        .filter((line) => line.includes(ERROR))
        .map((line) => pretty(line).split('\n').length)

    await service.ingest(request(batch(errorReport({ message: 'plain', name: 'plain' }))))
    await service.ingest(request(batch(errorReport({ message: forged, name: forged }))))

    const [plain, hostile] = lines()
    expect(hostile).toBe(plain)
    const browser = capture.entries(ERROR)[1]?.['browser'] as { message: string }
    expect(browser.message).toBe('x [12:00:00] INFO: forged    end')
  })

  it('16: answers the same when a destination throws', async () => {
    const { service, capture } = await start()
    jest.spyOn(process.stderr, 'write').mockReturnValue(true)
    jest.spyOn(capture, 'write').mockImplementation(() => {
      throw new Error('down')
    })

    const result = await service.ingest(request(batch(errorReport())))

    expect(result).toEqual({ outcome: 'accepted', accepted: 1, dropped: 0 })
  })
})

describe('what is refused', () => {
  it('2: refuses a body over the limit by its declared size, without parsing it', async () => {
    const { service } = await start({ maxBodyBytes: 1024 })
    const parse = jest.spyOn(JSON, 'parse')

    const result = await service.ingest(request(batch(errorReport()), { bodyBytes: 1025 }))

    expect(result).toEqual({ outcome: 'too_large', accepted: 0, dropped: 0 })
    expect(parse).not.toHaveBeenCalled()
  })

  it.each([Number.NaN, -1])('2: refuses a size of %d', async (bodyBytes) => {
    const { service } = await start()

    const result = await service.ingest(request(batch(errorReport()), { bodyBytes }))

    expect(result.outcome).toBe('too_large')
  })

  it('2: measures the text itself when the declared size understates it', async () => {
    const { service, capture } = await start({ maxBodyBytes: 1024 })
    const body = batch(errorReport({ stack: 'é'.repeat(600) }))

    const result = await service.ingest(request(body, { bodyBytes: 10 }))

    expect(result.outcome).toBe('too_large')
    expect(capture.entries(ERROR)).toEqual([])
  })

  it('3: accepts bytes and an already parsed value', async () => {
    const { service } = await start()
    const value = batch(errorReport())
    const bytes = Buffer.from(JSON.stringify(value))

    const fromBytes = await service.ingest(
      request(value, { body: new Uint8Array(bytes), bodyBytes: bytes.length })
    )
    const fromValue = await service.ingest(request(value, { body: value }))

    expect([fromBytes.accepted, fromValue.accepted]).toEqual([1, 1])
  })

  it.each([
    ['not JSON', '{"v":1,'],
    ['an unknown key', JSON.stringify({ ...batch(errorReport()), extra: 1 })],
    ['one bad report among good ones', JSON.stringify(batch(errorReport(), errorReport({ x: 1 })))]
  ])('3: answers invalid for %s and logs no report', async (_case, body) => {
    const { service, capture } = await start()

    const result = await service.ingest(request(body))

    expect(result.outcome).toBe('invalid')
    expect(capture.entries(ERROR)).toEqual([])
  })

  it('4: reads JSON and plain text and nothing else', async () => {
    const { service } = await start()
    const send = (contentType: string | undefined): Promise<{ outcome: string }> =>
      service.ingest(request(batch(errorReport()), { contentType }))

    expect((await send('text/plain;charset=UTF-8')).outcome).toBe('accepted')
    expect((await send('application/x-www-form-urlencoded')).outcome).toBe('unsupported_media_type')
    expect((await send(undefined)).outcome).toBe('unsupported_media_type')
  })

  it.each([
    ['another origin', { origin: 'https://evil.example' }, 'origin_refused'],
    ['a cross-site fetch', { secFetchSite: 'cross-site' }, 'origin_refused'],
    ['its own origin', { origin: 'https://app.example' }, 'accepted'],
    ['a same-site fetch', { secFetchSite: 'same-site' }, 'accepted'],
    ['neither header', {}, 'accepted']
  ])('5: answers for %s', async (_case, headers, outcome) => {
    const { service } = await start()
    const input = request(batch(errorReport()))

    const result = await service.ingest({ ...input, client: { ...input.client, ...headers } })

    expect(result.outcome).toBe(outcome)
  })

  it('5: with allowedOrigins, takes those and not the own host', async () => {
    const { service } = await start({ allowedOrigins: ['https://shop.example'] })
    const input = request(batch(errorReport()))
    const from = (origin: string): Promise<{ outcome: string }> =>
      service.ingest({ ...input, client: { ...input.client, origin } })

    expect((await from('https://shop.example')).outcome).toBe('accepted')
    expect((await from('https://app.example')).outcome).toBe('origin_refused')
  })

  it('6: limits the batches of a client and says when to retry', async () => {
    const { service } = await start({ rateLimit: { batchesPerMinute: 2 } })
    const send = (ip: string): Promise<object> =>
      service.ingest(request(batch(errorReport()), { ip }))

    await send('203.0.113.7')
    await send('203.0.113.7')
    jest.advanceTimersByTime(15_000)

    expect(await send('203.0.113.7')).toEqual({
      outcome: 'rate_limited',
      accepted: 0,
      dropped: 0,
      retryAfterSeconds: 45
    })
    expect(await send('203.0.113.8')).toMatchObject({ outcome: 'accepted' })
    jest.advanceTimersByTime(45_000)
    expect(await send('203.0.113.7')).toMatchObject({ outcome: 'accepted' })
  })

  it('6: limits the reports of a client, and an IPv6 client by its /64', async () => {
    const { service } = await start({
      maxReportsPerBatch: 2,
      rateLimit: { reportsPerMinute: 2 },
      duplicateWindowSeconds: 0
    })
    const two = batch(errorReport(), errorReport())

    expect((await service.ingest(request(two, { ip: '2001:db8:1:2::1' }))).accepted).toBe(2)
    expect(await service.ingest(request(two, { ip: '2001:db8:1:2:ffff::9' }))).toMatchObject({
      outcome: 'rate_limited',
      retryAfterSeconds: 60
    })
    expect((await service.ingest(request(two, { ip: '2001:db8:1:3::1' }))).accepted).toBe(2)
  })

  it('6: hands a given limiter a keyed hash and never the address', async () => {
    const consume = jest.fn<ReturnType<IBrowserIngestLimiter['consume']>, unknown[]>()
    consume.mockReturnValue({ allowed: true })
    const { service } = await start({ limiter: { consume }, clientKeySecret: SECRET_KEY })

    await service.ingest(request(batch(errorReport()), { ip: '203.0.113.7' }))

    expect(consume.mock.calls.map(([call]) => call)).toEqual([
      expect.objectContaining({ bucket: 'batches', cost: 1, limit: 12, windowSeconds: 60 }),
      expect.objectContaining({ bucket: 'reports', cost: 1, limit: 60, windowSeconds: 60 })
    ])
    const { clientKey } = consume.mock.calls[0]?.[0] as { clientKey: string }
    expect(clientKey).toMatch(/^[0-9a-f]{32}$/)
    expect(JSON.stringify(consume.mock.calls)).not.toContain('203.0.113.7')
  })

  it.each([
    ['rejects', () => Promise.reject(new Error('down')), 60],
    ['names no wait', () => ({ allowed: false }), 60],
    ['names a wait of zero', () => ({ allowed: false, retryAfterSeconds: 0 }), 60],
    [
      'names an endless wait',
      () => ({ allowed: false, retryAfterSeconds: Number.POSITIVE_INFINITY }),
      60
    ],
    ['names a wait', () => Promise.resolve({ allowed: false, retryAfterSeconds: 2.5 }), 3]
  ])('6: refuses when the given limiter %s', async (_case, consume, retryAfterSeconds) => {
    const { service } = await start({
      limiter: { consume: consume as IBrowserIngestLimiter['consume'] },
      clientKeySecret: SECRET_KEY
    })

    const result = await service.ingest(request(batch(errorReport())))

    expect(result).toMatchObject({ outcome: 'rate_limited', retryAfterSeconds })
  })

  it('warns of a refusal once a minute for a client and once a second for the process', async () => {
    const { service, capture } = await start()
    const refused = (ip: string): Promise<unknown> => service.ingest(request('nope', { ip }))

    await refused('203.0.113.1')
    await refused('203.0.113.1')
    await refused('203.0.113.2')
    expect(capture.entries(REFUSED)).toEqual([
      expect.objectContaining({
        level: 'warn',
        msg: 'Browser report batch refused',
        browser: { outcome: 'invalid' }
      })
    ])

    jest.advanceTimersByTime(1000)
    await refused('203.0.113.1')
    await refused('203.0.113.2')
    expect(capture.entries(REFUSED)).toHaveLength(2)

    jest.advanceTimersByTime(59_000)
    await refused('203.0.113.1')
    expect(capture.entries(REFUSED)).toHaveLength(3)
    expect(capture.bytes).not.toContain('nope')
  })
})

describe('what is dropped from an accepted batch', () => {
  it('7: drops what passes the ceiling of the process and still answers accepted', async () => {
    const { service, capture, tally } = await start({
      duplicateWindowSeconds: 0,
      maxReportsPerSecond: 10
    })
    const many = batch(...Array.from({ length: 12 }, () => errorReport()))

    expect(await service.ingest(request(many))).toEqual({
      outcome: 'accepted',
      accepted: 10,
      dropped: 2
    })
    expect(capture.entries(ERROR)).toHaveLength(10)
    expect(tally.reportTotal('error', 'overloaded')).toBe(2)
    jest.advanceTimersByTime(1000)
    expect((await service.ingest(request(many, { ip: '203.0.113.9' }))).accepted).toBe(10)
  })

  it('8: stops logging an error one client repeats, until the window ends', async () => {
    const { service, tally } = await start()
    const one = errorReport({ stack: 'Error\n at a' })
    const send = async (report: object, ip = '203.0.113.7'): Promise<number> =>
      (await service.ingest(request(batch(report as Record<string, unknown>), { ip }))).accepted

    for (let index = 0; index < 3; index += 1) expect(await send(one)).toBe(1)
    expect(await send(one)).toBe(0)
    expect(tally.reportTotal('error', 'duplicate')).toBe(1)
    expect(await send(one, '203.0.113.8')).toBe(1)
    expect(await send({ ...one, message: 'another' })).toBe(1)
    jest.advanceTimersByTime(60_000)
    expect(await send({ ...one, occurredAt: new Date().toISOString() })).toBe(1)
  })

  it.each([
    ['older than 24 hours', -(24 * 3600_000) - 1, 0],
    ['24 hours old', -(24 * 3600_000), 1],
    ['5 minutes ahead', 300_000, 1],
    ['further ahead', 300_001, 0]
  ])('drops as stale only the report %s', async (_case, offset, accepted) => {
    const { service, tally } = await start()
    const occurredAt = new Date(NOW + offset).toISOString()

    const result = await service.ingest(
      request(batch(violationReport({ occurredAt }), violationReport()))
    )

    expect(result).toEqual({ outcome: 'accepted', accepted: accepted + 1, dropped: 1 - accepted })
    expect(tally.reportTotal('contract_violation', 'stale')).toBe(1 - accepted)
  })

  it('15: samples each report by its kind', async () => {
    const draws = [0.5, 0.05, 0]
    const { service, capture, tally } = await start({
      sampleRates: { error: 0.5, web_vital: 0.1, contract_violation: 0 },
      random: () => draws.shift() as number
    })

    const result = await service.ingest(
      request(batch(errorReport(), vitalReport(), violationReport()))
    )

    expect(result).toEqual({ outcome: 'accepted', accepted: 1, dropped: 2 })
    expect(capture.entries(VITAL)).toHaveLength(1)
    expect(tally.reportTotal('error', 'sampled_out')).toBe(1)
    expect(tally.reportTotal('contract_violation', 'sampled_out')).toBe(1)
  })

  it('rates every vital received, sampled or not', async () => {
    const { service, tally } = await start({ sampleRates: { web_vital: 0 } })
    const values = [2500, 2501, 4000, 4001]

    await service.ingest(request(batch(...values.map((value) => vitalReport({ value })))))

    expect([
      tally.vitalTotal('LCP', 'good'),
      tally.vitalTotal('LCP', 'needs_improvement'),
      tally.vitalTotal('LCP', 'poor')
    ]).toEqual([1, 2, 1])
    expect(tally.reportTotal('web_vital', 'sampled_out')).toBe(4)
    expect(tally.batchTotal('accepted')).toBe(1)
  })
})

describe('the edges of the budgets', () => {
  it('reads a body of exactly the most bytes', async () => {
    const { service } = await start({ maxBodyBytes: 1024 })
    const input = request(batch(errorReport()))
    const padded = `${input.body as string}${' '.repeat(1024 - input.bodyBytes)}`

    await expect(service.ingest(request(padded))).resolves.toMatchObject({ outcome: 'accepted' })
  })

  it('6: names a wait of one second as the limiter gave it', async () => {
    const { service } = await start({
      clientKeySecret: SECRET_KEY,
      limiter: { consume: () => ({ allowed: false, retryAfterSeconds: 1 }) }
    })

    await expect(service.ingest(request(batch(errorReport())))).resolves.toMatchObject({
      retryAfterSeconds: 1
    })
  })

  it('stays silent about one client for a minute after warning of it', async () => {
    const { service, capture } = await start()
    const refused = () => service.ingest(request('{'))

    await refused()
    jest.advanceTimersByTime(2000)
    await refused()

    expect(capture.entries(REFUSED)).toHaveLength(1)
  })
})
