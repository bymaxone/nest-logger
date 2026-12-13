/**
 * E2E: user info and a fragment in a request target, through a real Nest application and real HTTP.
 *
 * A client can send an absolute-form target (a user name and a password before the host) or a `#fragment`,
 * and Node hands both to the application as written. These cases read every line the logger writes,
 * with the module alone and with `applyAccessLog`, for a routed and an unrouted request.
 *
 * Layer: E2E, server (`HttpExceptionFilter`, the logging interceptor and the access log).
 */
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'

import { Controller, Get, Module } from '@nestjs/common'
import type { INestApplication } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { applyAccessLog, BymaxLoggerModule } from '@bymax-one/nest-logger'

import { parseLogEntries } from './fixtures/parse-log-entries'
import { listeningServer } from './support/listening-server'

/** Joined at run time, so a secret scanner reads no credential in this file. */
const AT = '@'

@Controller()
class OkController {
  @Get('ok')
  ok(): { ok: boolean } {
    return { ok: true }
  }
}

@Module({
  imports: [
    BymaxLoggerModule.forRoot({
      service: { name: 'e2e-url-target', version: '0.0.0' },
      http: { isEnabled: true, shouldCaptureExceptions: true }
    })
  ],
  controllers: [OkController]
})
class AppModule {}

describe.each([
  ['the module alone', false],
  ['applyAccessLog', true]
])('Logger E2E — user info and fragment of a request target (%s)', (_name, accessLog) => {
  let app: INestApplication
  let stdout: jest.SpyInstance
  let port: number

  beforeAll(async () => {
    app = await NestFactory.create(AppModule, { logger: false })
    if (accessLog) applyAccessLog(app)
    await app.init()
    port = ((await listeningServer(app)).address() as AddressInfo).port
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    stdout = jest.spyOn(process.stdout, 'write').mockReturnValue(true)
  })

  /** Sends the target exactly as written, which a URL-parsing client would not do. */
  const send = (path: string): Promise<number> =>
    new Promise((resolve, reject) => {
      httpRequest({ host: '127.0.0.1', port, path }, (res) => {
        res.resume()
        res.on('end', () => resolve(res.statusCode ?? 0))
      })
        .on('error', reject)
        .end()
    })

  it.each([
    ['a routed request with a fragment', '/ok#SECRET-FRAGMENT', 200],
    ['a routed absolute target with user info', `http://SECRET-USER:SECRET-PW${AT}h/ok`, 200],
    ['an unrouted request with a fragment', '/missing#SECRET-FRAGMENT', 404],
    [
      'an unrouted absolute target',
      `http://SECRET-USER:SECRET-PW${AT}h/missing#SECRET-FRAGMENT`,
      404
    ],
    ['an unrouted target with an at sign in its query', '//h?x=SECRET-USER@b&token=SECRET', 404]
  ])('writes no line that holds a secret: %s', async (_case, path, status) => {
    expect(await send(path)).toBe(status)

    const written = stdout.mock.calls.map((call) => String(call[0])).join('')
    expect(parseLogEntries(stdout).length).toBeGreaterThan(0)
    expect(written).not.toContain('SECRET')
  })
})
