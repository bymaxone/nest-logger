/**
 * E2E: a body parser run from a route interceptor, through a real Nest application and real HTTP.
 *
 * Such a parser raises its error inside the interceptor chain, so the error reaches the logging
 * interceptor as the parser built it, and with `applyAccessLog` the interceptor records it for the
 * middleware to write. With `shouldCaptureExceptions: false` the error also reaches Nest's own
 * exception handler, which hands it to `PinoLoggerService.error` once the logger is the
 * application's. No entry may carry what the client sent. Run for the module alone and with
 * `applyAccessLog`, with the library's filter on and off. An application error that keeps the
 * parser error as its `cause`, or among the errors of an `AggregateError`, is covered too.
 *
 * Layer: E2E, server (`HttpLoggingInterceptor`, `HttpAccessLogMiddleware`, `PinoLoggerService`).
 */
import { Catch, Controller, Module, Post, UseFilters, UseInterceptors } from '@nestjs/common'
import type {
  ArgumentsHost,
  CallHandler,
  ExceptionFilter,
  ExecutionContext,
  INestApplication,
  NestInterceptor
} from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { applyAccessLog, BymaxLoggerModule, PinoLoggerService } from '@bymax-one/nest-logger'
import { json } from 'express'
import type { Request, Response } from 'express'
import type { Observable } from 'rxjs'
import request from 'supertest'

import { parseLogEntries } from './fixtures/parse-log-entries'
import { listeningServer } from './support/listening-server'

const SECRET = 'hunter2-SENTINEL'

const parse = json({
  verify: (req, _res, body): void => {
    if (req.headers['x-refuse'] === 'yes') throw new Error(`refused ${body.toString()}`)
  }
})

/** Parses the body where a host might do it late: in the interceptor chain of one route. */
class ParseInInterceptor implements NestInterceptor {
  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp()
    await new Promise<void>((resolve, reject) => {
      parse(http.getRequest<Request>(), http.getResponse<Response>(), (error?: unknown) =>
        error === undefined ? resolve() : reject(error as Error)
      )
    })
    return next.handle()
  }
}

/** Parses as above, and throws an error of the application that keeps the parser error. */
class WrapParserError extends ParseInInterceptor {
  override async intercept(
    context: ExecutionContext,
    next: CallHandler
  ): Promise<Observable<unknown>> {
    try {
      return await super.intercept(context, next)
    } catch (error) {
      // Each route keeps the parser error in one place only, so each case proves one walk.
      throw context.getHandler().name === 'wrappedInAggregate'
        ? new AggregateError([error], 'import failed')
        : new Error('import failed', { cause: error })
    }
  }
}

/** A filter of the application that answers 500 for whatever it catches. */
@Catch()
class AnswerServerError implements ExceptionFilter {
  catch(_exception: unknown, host: ArgumentsHost): void {
    host.switchToHttp().getResponse<Response>().status(500).json({ statusCode: 500 })
  }
}

@Controller()
class LateParserController {
  @Post('late')
  @UseInterceptors(ParseInInterceptor)
  late(): { ok: boolean } {
    return { ok: true }
  }

  @Post('wrapped')
  @UseInterceptors(WrapParserError)
  wrapped(): { ok: boolean } {
    return { ok: true }
  }

  @Post('wrapped-in-aggregate')
  @UseInterceptors(WrapParserError)
  wrappedInAggregate(): { ok: boolean } {
    return { ok: true }
  }

  @Post('late-as-500')
  @UseFilters(AnswerServerError)
  @UseInterceptors(ParseInInterceptor)
  lateAsServerError(): { ok: boolean } {
    return { ok: true }
  }
}

/** A module importing the logger the way a host does, with the filter on or off. */
function hostModule(shouldCaptureExceptions: boolean): new () => object {
  @Module({
    imports: [
      BymaxLoggerModule.forRoot({
        service: { name: 'e2e-interceptor-parser', version: '0.0.0' },
        http: { isEnabled: true, shouldCaptureExceptions }
      })
    ],
    controllers: [LateParserController]
  })
  class AppModule {}
  return AppModule
}

describe.each([
  ['the module alone', false, true],
  ['applyAccessLog', true, true],
  ['the filter off', false, false],
  ['applyAccessLog, the filter off', true, false]
])('Logger E2E — a parser run from an interceptor (%s)', (_name, withAccessLog, withFilter) => {
  let app: INestApplication
  let stdout: jest.SpyInstance

  beforeAll(async () => {
    app = await NestFactory.create(hostModule(withFilter), {
      bufferLogs: true,
      bodyParser: false
    })
    app.useLogger(app.get(PinoLoggerService))
    if (withAccessLog) applyAccessLog(app)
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
    ['a body that does not parse', '/late', {}, SECRET, 400],
    ['a body `verify` refuses', '/late', { 'x-refuse': 'yes' }, `{"a":"${SECRET}"}`, 403],
    [
      'a charset the parser does not support',
      '/late',
      { 'content-type': `application/json; charset=${SECRET}` },
      '{"a":1}',
      415
    ],
    ['a parse error the application answers 500', '/late-as-500', {}, SECRET, 500]
  ])('writes no request content in any entry for %s', async (_n, path, headers, body, status) => {
    const response = await request(await listeningServer(app))
      .post(path)
      .set({ 'content-type': 'application/json', ...headers })
      .send(body)

    expect(response.status).toBe(status)
    const entries = parseLogEntries(stdout)
    expect(entries.map((entry) => entry['logKey'])).toContain(
      status === 500 && withAccessLog ? 'HTTP_REQUEST_SERVER_ERROR' : 'HTTP_REQUEST_CLIENT_ERROR'
    )
    if (!withFilter && status !== 500) {
      expect(entries.map((entry) => entry['context'])).toContain('ExceptionsHandler')
    }
    for (const entry of entries) {
      expect(JSON.stringify(entry)).not.toMatch(/hunter/i)
    }
  })

  it.each([
    ['its cause', '/wrapped'],
    ['one of its aggregated errors', '/wrapped-in-aggregate']
  ])('writes the fixed text where an application error keeps it as %s', async (_n, path) => {
    const response = await request(await listeningServer(app))
      .post(path)
      .set('content-type', 'application/json')
      .send(SECRET)

    expect(response.status).toBe(500)
    const written = parseLogEntries(stdout).map((entry) => JSON.stringify(entry))
    expect(written.join('\n')).toContain('request body could not be parsed')
    for (const entry of written) {
      expect(entry).not.toMatch(/hunter/i)
    }
  })
})
