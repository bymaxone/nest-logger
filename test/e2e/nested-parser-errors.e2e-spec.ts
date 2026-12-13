/**
 * E2E for a body parser error logged through the application's own logger: handed to it directly,
 * or kept inside an application error, as the error of an entry or under a field, under each error
 * configuration.
 *
 * Layer: E2E, server (`PinoLoggerService`).
 */
import { BadGatewayException, HttpException } from '@nestjs/common'
import type { INestApplicationContext } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { BymaxLoggerModule, PinoLoggerService } from '@bymax-one/nest-logger'
import type { BymaxLoggerModuleOptions } from '@bymax-one/nest-logger'

import { parseLogEntries } from './fixtures/parse-log-entries'

const parserError = (): Error =>
  Object.assign(new SyntaxError('Unexpected token in "hunter2-SENTINEL"'), {
    status: 400,
    expose: true,
    type: 'entity.parse.failed',
    body: 'hunter2-SENTINEL'
  })

const WRAPPERS: ReadonlyArray<readonly [string, () => Error]> = [
  ['its cause', () => new Error('import failed', { cause: parserError() })],
  [
    'its own cause field',
    () => Object.assign(new Error('import failed'), { cause: parserError() })
  ],
  ['an aggregated error', () => new AggregateError([parserError()], 'import failed')],
  [
    'its own errors field',
    () => Object.assign(new Error('import failed'), { errors: [parserError()] })
  ],
  [
    'the cause of its cause',
    () => new Error('a', { cause: new Error('b', { cause: parserError() }) })
  ],
  // `HttpException` keeps the cause it is given a second time, in `options`.
  [
    'the cause of an HttpException',
    () => new HttpException('upstream', 502, { cause: parserError() })
  ],
  [
    'the cause of a built-in exception',
    () => new BadGatewayException('upstream', { cause: parserError() })
  ],
  [
    'the cause of a wrapped HttpException',
    () => new Error('a', { cause: new HttpException('b', 502, { cause: parserError() }) })
  ]
]

describe.each<[string, Partial<BymaxLoggerModuleOptions>]>([
  ['the defaults', {}],
  ["errorOwnFields: 'safe'", { errorOwnFields: 'safe' }],
  ["redactStrategy: 'paths'", { redactStrategy: 'paths' }]
])('Logger E2E — a parser error kept inside another, under %s', (_name, options) => {
  let app: INestApplicationContext
  let logger: PinoLoggerService
  let stdout: jest.SpyInstance

  beforeAll(async () => {
    app = await NestFactory.createApplicationContext(
      BymaxLoggerModule.forRoot({ service: { name: 'e2e', version: '0' }, ...options }),
      { logger: false }
    )
    logger = app.get(PinoLoggerService)
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    stdout = jest.spyOn(process.stdout, 'write').mockReturnValue(true)
  })

  afterEach(() => stdout.mockRestore())

  const written = async (): Promise<string> => {
    await new Promise((resolve) => setImmediate(resolve))
    const entries = parseLogEntries(stdout)
    expect(entries).toHaveLength(1)
    return JSON.stringify(entries[0])
  }

  // The Nest-style methods, which a host calls with whatever it caught.
  it.each(['log', 'error', 'warn', 'fatal'] as const)(
    'writes the fixed text for one handed to %s(), as the message or after it',
    async (method) => {
      logger[method](parserError())
      const leading = await written()
      stdout.mockClear()
      logger[method]('import failed', parserError())

      for (const line of [leading, await written()]) {
        expect(line).toContain('request body could not be parsed')
        expect(line).not.toMatch(/hunter/i)
      }
    }
  )

  it.each(WRAPPERS)('writes the fixed text for one kept as %s', async (_shape, wrap) => {
    logger.errorStructured('K_A_B', wrap())
    const asError = await written()
    stdout.mockClear()
    logger.warnStructured('K_A_B', 'kept', undefined, { failure: wrap() })

    for (const line of [asError, await written()]) {
      expect(line).toContain('request body could not be parsed')
      expect(line).not.toMatch(/hunter/i)
    }
  })
})
