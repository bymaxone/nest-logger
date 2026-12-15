/**
 * E2E: the mounted browser report route over real HTTP.
 *
 * What only a running application shows: the framework's body parser ahead of the route, the
 * global prefix, versioning, and the access log of both wirings (the interceptor, and
 * `applyAccessLog` ahead of the parser), which the route is left out of while the request id
 * middleware still serves it.
 *
 * Layer: E2E, ingest.
 */
import { Controller, Get, Module, VersioningType } from '@nestjs/common'
import type { INestApplication, MiddlewareConsumer, NestModule } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { request as httpRequest } from 'node:http'
import type { AddressInfo, Server } from 'node:net'
import { gzipSync } from 'node:zlib'
import request from 'supertest'

import {
  applyAccessLog,
  applyRequestIdMiddleware,
  BymaxLoggerModule,
  type ILogDestination
} from '@bymax-one/nest-logger'
import { BymaxLoggerIngestModule } from '@bymax-one/nest-logger/ingest'
import { listeningServer } from './support/listening-server'

class CaptureDestination implements ILogDestination {
  readonly name = 'capture'
  readonly entries: Record<string, unknown>[] = []

  write(payload: string): void {
    this.entries.push(JSON.parse(payload) as Record<string, unknown>)
  }

  keys(prefix: string): string[] {
    return this.entries
      .map((entry) => String(entry['logKey']))
      .filter((logKey) => logKey.startsWith(prefix))
  }

  of(logKey: string): Record<string, unknown>[] {
    return this.entries.filter((entry) => entry['logKey'] === logKey)
  }
}

@Controller('ping')
class PingController {
  @Get()
  ping(): string {
    return 'pong'
  }
}

interface Running {
  app: INestApplication
  server: Server
  capture: CaptureDestination
}

interface Wiring {
  accessLogMiddleware: boolean
  prefix?: string
  versioning?: boolean
}

async function run({ accessLogMiddleware, prefix, versioning }: Wiring): Promise<Running> {
  const capture = new CaptureDestination()

  @Module({
    imports: [
      BymaxLoggerModule.forRoot({
        service: { name: 'browser-ingest-e2e', version: '1.0.0' },
        http: { isEnabled: true },
        destinations: [capture]
      }),
      BymaxLoggerIngestModule.forRoot({
        controller: true,
        maxBodyBytes: 2048,
        rateLimit: { batchesPerMinute: 12 }
      })
    ],
    controllers: [PingController]
  })
  class HostModule implements NestModule {
    configure(consumer: MiddlewareConsumer): void {
      if (!accessLogMiddleware) applyRequestIdMiddleware(consumer)
    }
  }

  const ref = await Test.createTestingModule({ imports: [HostModule] }).compile()
  const app = ref.createNestApplication({ logger: false })
  if (prefix !== undefined) app.setGlobalPrefix(prefix)
  if (versioning === true) app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' })
  if (accessLogMiddleware) applyAccessLog(app)
  await app.init()
  return { app, server: await listeningServer(app), capture }
}

/** Entries written on the response's `close` can trail the client's promise. */
async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 25)
  })
}

const report = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: 'error',
  occurredAt: new Date().toISOString(),
  route: '/sign-in',
  name: 'TypeError',
  message: 'x is undefined',
  handled: false,
  ...fields
})

const batch = (...reports: Record<string, unknown>[]): Record<string, unknown> => ({
  v: 1,
  release: '2.4.0',
  reports
})

/** Posts with chunked encoding, so no `Content-Length` is declared. */
function postChunked(server: Server, path: string, type: string, body: string): Promise<number> {
  const { port } = server.address() as AddressInfo
  return new Promise((resolve, reject) => {
    const sent = httpRequest(
      { host: '127.0.0.1', port, path, method: 'POST', headers: { 'content-type': type } },
      (response) => {
        response.resume()
        resolve(response.statusCode ?? 0)
      }
    )
    sent.on('error', reject)
    sent.write(body.slice(0, 10))
    sent.end(body.slice(10))
  })
}

/** The status and `Connection` of the answer to a request that asks to keep the connection. */
function answered(server: Server, path: string, body: string): Promise<[number, string]> {
  const { port } = server.address() as AddressInfo
  const headers = {
    'content-type': 'text/plain',
    'content-length': Buffer.byteLength(body),
    connection: 'keep-alive'
  }
  return new Promise((resolve, reject) => {
    const sent = httpRequest(
      { host: '127.0.0.1', port, path, method: 'POST', headers },
      (response) => {
        response.resume()
        resolve([response.statusCode ?? 0, String(response.headers.connection)])
        sent.destroy()
      }
    )
    sent.on('error', reject)
    sent.end(body)
  })
}

describe.each<[string, Wiring, string, string]>([
  ['the interceptor', { accessLogMiddleware: false }, '/client-reports', '/ping'],
  ['applyAccessLog', { accessLogMiddleware: true }, '/client-reports', '/ping'],
  [
    'the interceptor under a global prefix',
    { accessLogMiddleware: false, prefix: 'api' },
    '/api/client-reports',
    '/api/ping'
  ],
  [
    'applyAccessLog under a global prefix and versioning',
    { accessLogMiddleware: true, prefix: 'api', versioning: true },
    '/api/client-reports',
    '/api/v1/ping'
  ],
  [
    'the interceptor under a prefix with doubled slashes',
    { accessLogMiddleware: false, prefix: '//api//' },
    '//api//client-reports',
    '//api//ping'
  ]
])('the ingest route with %s', (_name, wiring, route, other) => {
  let running: Running

  beforeAll(async () => {
    running = await run(wiring)
  })

  afterAll(async () => {
    await running.app.close()
  })

  beforeEach(() => {
    running.capture.entries.length = 0
  })

  it('17: logs the report and no access entry, and still gives the request an id', async () => {
    const response = await request(running.server).post(route).send(batch(report())).expect(204)
    await settle()

    expect(response.text).toBe('')
    expect(response.headers['access-control-allow-origin']).toBeUndefined()
    expect(response.headers['x-request-id']).toEqual(expect.any(String))
    expect(running.capture.of('BROWSER_ERROR_REPORTED')).toEqual([
      expect.objectContaining({ requestId: response.headers['x-request-id'] })
    ])
    expect(running.capture.keys('HTTP_')).toEqual([])
  })

  it('takes no tenant from a request header for an anonymous report', async () => {
    await request(running.server)
      .post(route)
      .set('x-tenant-id', 'forged-tenant')
      .send(batch(report()))
      .expect(204)
    await settle()

    const [entry] = running.capture.of('BROWSER_ERROR_REPORTED')
    expect(entry).toHaveProperty('requestId')
    expect(JSON.stringify(running.capture.entries)).not.toContain('forged-tenant')
  })

  it('17: leaves every other route in the access log', async () => {
    await request(running.server).get(other).expect(200)
    await settle()

    expect(running.capture.keys('HTTP_').length).toBeGreaterThan(0)
  })
})

describe('what the route answers', () => {
  let running: Running
  const route = '/client-reports'

  beforeEach(async () => {
    running = await run({ accessLogMiddleware: false })
  })

  afterEach(async () => {
    await running.app.close()
  })

  const reported = (): number => running.capture.of('BROWSER_ERROR_REPORTED').length

  it('1, 4: takes a batch sent as plain text, as a beacon sends it', async () => {
    await request(running.server)
      .post(route)
      .set('Content-Type', 'text/plain;charset=UTF-8')
      .send(JSON.stringify(batch(report())))
      .expect(204)

    expect(reported()).toBe(1)
  })

  it('1: takes a chunked plain text body', async () => {
    const status = await postChunked(
      running.server,
      route,
      'text/plain',
      JSON.stringify(batch(report()))
    )

    expect([status, reported()]).toEqual([204, 1])
  })

  it.each(['application/json', 'text/plain'])('2: refuses a large %s body', async (type) => {
    await request(running.server)
      .post(route)
      .set('Content-Type', type)
      .send(JSON.stringify(batch(report({ stack: 'a'.repeat(3000) }))))
      .expect(413)

    expect(reported()).toBe(0)
  })

  it('2: stops at the limit while reading a chunked body', async () => {
    const status = await postChunked(running.server, route, 'text/plain', 'a'.repeat(100_000))

    expect(status).toBe(413)
  })

  it('2: refuses a compressed body a parser inflated past what its length says', async () => {
    const { port } = running.server.address() as AddressInfo
    const sent = JSON.stringify(batch(report({ stack: 'a'.repeat(90_000) })))

    const response = await fetch(`http://127.0.0.1:${String(port)}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
      body: gzipSync(sent)
    })

    expect([response.status, reported()]).toEqual([413, 0])
  })

  it('2: refuses a body a parser read that declared no length', async () => {
    const status = await postChunked(
      running.server,
      route,
      'application/json',
      JSON.stringify(batch(report()))
    )

    expect([status, reported()]).toEqual([413, 0])
  })

  it.each([
    ['text that is not JSON', 'text/plain', '{"v":'],
    ['JSON the parser refuses', 'application/json', '{"v":'],
    ['an unknown key', 'application/json', JSON.stringify({ ...batch(report()), extra: 1 })]
  ])('3: answers 400 to %s', async (_case, type, body) => {
    await request(running.server).post(route).set('Content-Type', type).send(body).expect(400)

    expect(reported()).toBe(0)
  })

  it('2: closes the connection after refusing an oversized declared length', async () => {
    expect(await answered(running.server, route, JSON.stringify(batch(report())))).toEqual([
      204,
      'keep-alive'
    ])
    expect(await answered(running.server, route, 'x'.repeat(4096))).toEqual([413, 'close'])
  })

  it('4: answers 415 to a form', async () => {
    await request(running.server).post(route).type('form').send('v=1').expect(415)
  })

  it.each<[string, Record<string, string>, number]>([
    ['another origin', { Origin: 'https://evil.example' }, 403],
    ['a cross-site fetch', { 'Sec-Fetch-Site': 'cross-site' }, 403],
    ['the own origin', { Host: 'app.example', Origin: 'https://app.example' }, 204]
  ])('5: answers %s', async (_case, headers, status) => {
    await request(running.server).post(route).set(headers).send(batch(report())).expect(status)
  })

  it('5: answers no preflight and emits no CORS header', async () => {
    const response = await request(running.server)
      .options(route)
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST')
      .expect(404)

    expect(response.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('6: answers 429 with Retry-After, whatever address a header claims', async () => {
    for (let index = 0; index < 12; index += 1) {
      await request(running.server)
        .post(route)
        .set('X-Forwarded-For', `198.51.100.${index}`)
        .send(batch(report()))
        .expect(204)
    }

    const response = await request(running.server)
      .post(route)
      .set('X-Forwarded-For', '198.51.100.99')
      .send(batch(report()))
      .expect(429)

    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0)
  })

  it('11: a line break in a report stays out of the entry', async () => {
    await request(running.server)
      .post(route)
      .send(batch(report({ message: 'a\nforged line' })))
      .expect(204)

    expect(running.capture.of('BROWSER_ERROR_REPORTED')[0]).toMatchObject({
      browser: { message: 'a forged line' }
    })
  })

  it('16: answers 204 when a destination throws', async () => {
    jest.spyOn(process.stderr, 'write').mockReturnValue(true)
    jest.spyOn(running.capture, 'write').mockImplementation(() => {
      throw new Error('down')
    })

    await request(running.server).post(route).send(batch(report())).expect(204)
  })
})
