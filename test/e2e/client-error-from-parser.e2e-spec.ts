/**
 * E2E: the client errors the real body parser raises, through a real Nest application and real HTTP.
 *
 * A body over the limit (413), an unsupported content encoding or charset (415) and a body that is
 * not JSON (400) reach `HttpExceptionFilter` as exceptions NestJS 12 builds around them. The filter
 * keeps their status; for the two 415 types it answers and logs a fixed text that echoes nothing the
 * client sent. A client error a middleware passes to `next()` with `expose: false` is answered with the
 * generic 500 and logged as unhandled, and so is an application exception of the same shape. The same decisions for each error shape are pinned with doubles in
 * `src/server/filters/http-exception.filter.client-errors.spec.ts`.
 *
 * Layer: E2E, server (`HttpExceptionFilter` and the body parser Nest mounts).
 */
import { Body, Controller, Get, HttpException, Module, Post, RequestMethod } from '@nestjs/common'
import type { INestApplication, MiddlewareConsumer, NestModule } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { applyAccessLog, BymaxLoggerModule } from '@bymax-one/nest-logger'
import request from 'supertest'

import { parseLogEntries } from './fixtures/parse-log-entries'
import { listeningServer } from './support/listening-server'

@Controller()
class EchoController {
  @Post('echo')
  echo(@Body() _body: unknown): { ok: boolean } {
    return { ok: true }
  }
}

@Module({
  imports: [
    BymaxLoggerModule.forRoot({
      service: { name: 'e2e-client-error', version: '0.0.0' },
      http: { isEnabled: true, shouldCaptureExceptions: true }
    })
  ],
  controllers: [EchoController]
})
class AppModule {}

describe('Logger E2E — a client error from the real body parser', () => {
  let app: INestApplication
  let stdout: jest.SpyInstance

  beforeAll(async () => {
    app = await NestFactory.create(AppModule, { logger: false })
    await app.init()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    stdout = jest.spyOn(process.stdout, 'write').mockReturnValue(true)
  })

  afterEach(() => {
    stdout.mockRestore()
  })

  it.each([
    ['a body over the limit', {}, JSON.stringify({ a: 'x'.repeat(200_000) }), 413],
    ['an unsupported content encoding', { 'content-encoding': 'unknown' }, '{"a":1}', 415],
    ['truncated JSON', {}, '{"a":', 400]
  ])('answers %s with its status', async (_name, headers, body, code) => {
    const res = await request(await listeningServer(app))
      .post('/echo')
      .set('content-type', 'application/json')
      .set(headers)
      .send(body)

    expect(res.status).toBe(code)
    expect(res.body.statusCode).toBe(code)
  })

  it.each([
    [
      'a content encoding',
      { 'content-type': 'application/json', 'content-encoding': 'x-CLIENT-MARKER' },
      'unsupported content encoding'
    ],
    [
      'a charset',
      { 'content-type': 'application/json; charset=CLIENT-MARKER' },
      'unsupported charset'
    ]
  ])(
    'echoes nothing of the client when it names %s the body parser does not support',
    async (_name, headers, message) => {
      const res = await request(await listeningServer(app))
        .post('/echo')
        .set(headers)
        .send('{"a":1}')

      expect(res.status).toBe(415)
      expect(res.body).toEqual({ statusCode: 415, message })
      const handled = parseLogEntries(stdout).find(
        (entry) => entry['logKey'] === 'HTTP_EXCEPTION_HANDLED'
      )
      expect(handled).toMatchObject({ msg: message, status: 415 })
      const written = stdout.mock.calls.map((call) => String(call[0])).join('')
      expect(JSON.stringify([res.body, written])).not.toMatch(/marker/i)
    }
  )
})

/** A route that builds, itself, the exception NestJS builds for a hidden error. */
@Controller()
class OwnExceptionController {
  @Get('own')
  own(): never {
    const cause = Object.assign(new Error('CLIENT-MARKER'), {
      status: 401,
      statusCode: 401,
      expose: false
    })
    throw new HttpException('Unauthorized', 401, { cause })
  }
}

/** A module whose middleware raises a client error that must not reach the client. */
@Module({
  imports: [
    BymaxLoggerModule.forRoot({
      service: { name: 'e2e-client-error', version: '0.0.0' },
      http: { isEnabled: true, shouldCaptureExceptions: true }
    })
  ],
  controllers: [EchoController, OwnExceptionController]
})
class HiddenErrorModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply((_req: unknown, _res: unknown, next: (error: Error) => void) => {
        next(
          Object.assign(new Error('CLIENT-MARKER'), {
            status: 401,
            statusCode: 401,
            expose: false
          })
        )
      })
      .forRoutes({ path: 'echo', method: RequestMethod.POST })
  }
}

describe.each([
  ['the module alone', false],
  ['the module and applyAccessLog', true]
])('Logger E2E — a client error a middleware does not expose, with %s', (_name, hasAccessLog) => {
  let app: INestApplication
  let stdout: jest.SpyInstance

  beforeAll(async () => {
    app = await NestFactory.create(HiddenErrorModule, { logger: false })
    if (hasAccessLog) applyAccessLog(app)
    await app.init()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    stdout = jest.spyOn(process.stdout, 'write').mockReturnValue(true)
  })

  afterEach(() => {
    stdout.mockRestore()
  })

  /*
   * Given a 401 with `expose: false` that a middleware passes to `next()`
   * When the request is answered
   * Then the answer is the generic 500, the error's message is in neither its body nor its headers,
   * and the operator's entry carries the error as unhandled
   */
  it('answers the generic 500 and logs the error as unhandled', async () => {
    const res = await request(await listeningServer(app)).post('/echo')

    expect(res.status).toBe(500)
    expect(res.body).toEqual({ statusCode: 500, message: 'Internal server error' })
    expect(JSON.stringify([res.text, res.headers])).not.toContain('CLIENT-MARKER')
    const unhandled = parseLogEntries(stdout).filter(
      (entry) => entry['logKey'] === 'HTTP_EXCEPTION_UNHANDLED'
    )
    expect(unhandled).toEqual([
      expect.objectContaining({
        status: 500,
        err: expect.objectContaining({ message: 'CLIENT-MARKER' })
      })
    ])
  })

  /*
   * Given a route that throws an `HttpException` with the status text and a hidden error as `cause`
   * When the request is answered
   * Then it is the generic 500, because nothing tells it from the exception NestJS builds
   */
  it('answers the generic 500 for an application exception of the same shape', async () => {
    const res = await request(await listeningServer(app)).get('/own')

    expect(res.status).toBe(500)
    expect(res.body).toEqual({ statusCode: 500, message: 'Internal server error' })
  })
})
