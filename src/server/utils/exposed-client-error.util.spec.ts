/**
 * Pins `readExposedClientError`: the `http-errors` shape is read only when it says the message is
 * safe to expose and the status is a client error, and a hostile object never makes it throw.
 * Pins `readRebuiltClientError`: only the `HttpException` the adapter builds is read back.
 * Pins `readRebuiltHiddenError`: only the `HttpException` the adapter builds for a hidden error.
 * Pins `readRebuiltParserError`: a parser cause is read only when the exception repeats its message.
 * Pins `withoutParserText`: a parser error gives way to the fixed text, and any other error is kept.
 * Pins `linkWithoutParserText`: the same holds for a `cause` and for a list of `errors`, and a
 * list is replaced only when one of its members is.
 * Pins `optionsWithoutParserText`: the same holds for the `cause` inside `options`.
 *
 * Layer: server, utils, tests.
 */
import { BadRequestException, HttpException } from '@nestjs/common'

import {
  linkWithoutParserText,
  optionsWithoutParserText,
  readExposedClientError,
  readRebuiltClientError,
  readRebuiltHiddenError,
  readRebuiltParserError,
  withoutParserText
} from './exposed-client-error.util'

describe('readExposedClientError', () => {
  it.each([
    ['status', { status: 413, expose: true, message: 'm' }, 413],
    ['statusCode', { statusCode: 415, expose: true, message: 'm' }, 415],
    ['the lowest client status', { status: 400, expose: true, message: 'm' }, 400],
    ['the highest client status', { status: 499, expose: true, message: 'm' }, 499],
    ['status before statusCode', { status: 404, statusCode: 413, expose: true, message: 'm' }, 404]
  ])('reads %s', (_name, value, status) => {
    expect(readExposedClientError(value)).toEqual({ status, message: 'm', logMessage: 'm' })
  })

  it.each([
    ['null', null],
    ['a string', 'x'],
    ['a number', 413],
    ['undefined', undefined],
    ['no expose', { status: 413, message: 'm' }],
    ['expose false', { status: 413, expose: false, message: 'm' }],
    ['expose as text', { status: 413, expose: 'true', message: 'm' }],
    ['a status below 400', { status: 399, expose: true, message: 'm' }],
    ['a status of 500', { status: 500, expose: true, message: 'm' }],
    ['a fractional status', { status: 413.5, expose: true, message: 'm' }],
    ['a status as text', { status: '413', expose: true, message: 'm' }],
    ['no status', { expose: true, message: 'm' }],
    ['no message', { status: 413, expose: true }],
    ['a message that is not text', { status: 413, expose: true, message: 7 }]
  ])('reads nothing from %s', (_name, value) => {
    expect(readExposedClientError(value)).toBeUndefined()
  })

  it('reads nothing, without throwing, from an object whose getter throws', () => {
    const hostile = {
      expose: true,
      message: 'm',
      get status(): number {
        throw new Error('boom')
      }
    }

    expect(readExposedClientError(hostile)).toBeUndefined()
  })

  it('reads nothing, without throwing, from a Proxy whose get trap throws', () => {
    const proxy = new Proxy(
      {},
      {
        get: () => {
          throw new Error('trap')
        }
      }
    )

    expect(readExposedClientError(proxy)).toBeUndefined()
  })

  it.each([
    [
      'encoding.unsupported',
      'unsupported content encoding "x-CLIENT"',
      'unsupported content encoding',
      'unsupported content encoding'
    ],
    [
      'charset.unsupported',
      'unsupported charset "CLIENT"',
      'unsupported charset',
      'unsupported charset'
    ],
    [
      'entity.parse.failed',
      `Unexpected token 'h', "hunter2" is not valid JSON`,
      `Unexpected token 'h', "hunter2" is not valid JSON`,
      'request body could not be parsed'
    ],
    [
      'entity.verify.failed',
      'verify says hunter2',
      'verify says hunter2',
      'request body verification failed'
    ]
  ])('words an error of type %s for the client and for the log', (type, thrown, sent, logged) => {
    const error = { status: 415, expose: true, type, message: thrown }

    expect(readExposedClientError(error)).toEqual({
      status: 415,
      message: sent,
      logMessage: logged,
      bodyParserType: type
    })
  })

  it.each([
    ['entity.too.large', 'request entity too large'],
    ['request.aborted', 'request aborted'],
    ['something.else', 'a message of its own']
  ])(
    'passes the message of an error of type %s through, to the client and to the log',
    (type, m) => {
      const error = { status: 413, expose: true, type, message: m }

      expect(readExposedClientError(error)).toEqual({ status: 413, message: m, logMessage: m })
    }
  )

  it('keeps the message of an error with no type, or a type that is not text', () => {
    expect(readExposedClientError({ status: 415, expose: true, message: 'm' })?.message).toBe('m')
    expect(
      readExposedClientError({ status: 415, expose: true, type: 7, message: 'm' })?.message
    ).toBe('m')
  })
})

describe('readRebuiltClientError', () => {
  const cause = Object.assign(new Error('unsupported charset "X"'), {
    status: 415,
    expose: true,
    type: 'charset.unsupported'
  })
  const rebuilt = (response: string | object, status: number, from: unknown = cause) =>
    new HttpException(response, status, { cause: from })

  it('reads the cause of the exception the adapter built, with the fixed message', () => {
    expect(readRebuiltClientError(rebuilt(cause.message, 415))).toEqual({
      status: 415,
      message: 'unsupported charset',
      logMessage: 'unsupported charset',
      bodyParserType: 'charset.unsupported'
    })
  })

  it.each([
    ['a response of the application', rebuilt('refused', 415)],
    ['an object response', rebuilt({ message: cause.message }, 415)],
    ['another status', rebuilt(cause.message, 400)],
    ['no cause', new HttpException(cause.message, 415)],
    [
      'a cause that is not exposed',
      rebuilt('m', 415, Object.assign(new Error('m'), { status: 415 }))
    ],
    ['a subclass', new BadRequestException(cause.message, { cause })]
  ])('reads nothing from %s', (_name, exception) => {
    expect(readRebuiltClientError(exception)).toBeUndefined()
  })

  it('reads nothing from a subclass whose status, response and cause match the adapter shape', () => {
    // Arrange: everything but the prototype is what the adapter builds, so only the
    // "plain HttpException, never a subclass" rule can refuse it.
    class ApplicationHttpException extends HttpException {}
    const exception = new ApplicationHttpException(cause.message, 415, { cause })

    // Act / Assert
    expect(readRebuiltClientError(rebuilt(cause.message, 415))).toBeDefined()
    expect(readRebuiltClientError(exception)).toBeUndefined()
  })

  it('reads nothing, without throwing, from an exception whose status cannot be read', () => {
    const exception = rebuilt(cause.message, 415)
    Object.defineProperty(exception, 'getStatus', {
      value: () => {
        throw new Error('hostile')
      }
    })

    expect(readRebuiltClientError(exception)).toBeUndefined()
  })
})

describe('readRebuiltParserError', () => {
  const cause = Object.assign(new SyntaxError('Unexpected token in "X"'), {
    status: 400,
    expose: true,
    type: 'entity.parse.failed'
  })

  it('reads the fixed log text of the parser from the cause', () => {
    const exception = new BadRequestException(cause.message, { cause })

    expect(readRebuiltParserError(exception)).toMatchObject({
      logMessage: 'request body could not be parsed',
      bodyParserType: 'entity.parse.failed'
    })
  })

  it.each([
    ['a message of the application', new BadRequestException('refused', { cause })],
    ['no cause', new BadRequestException(cause.message)],
    [
      'a cause no parser typed',
      new BadRequestException('m', {
        cause: Object.assign(new Error('m'), { status: 400, expose: true })
      })
    ]
  ])('reads nothing from %s', (_name, exception) => {
    expect(readRebuiltParserError(exception)).toBeUndefined()
  })

  it('reads nothing, without throwing, from an exception whose cause cannot be read', () => {
    const exception = new BadRequestException(cause.message)
    Object.defineProperty(exception, 'cause', {
      get: () => {
        throw new Error('hostile')
      }
    })

    expect(readRebuiltParserError(exception)).toBeUndefined()
  })
})

/** An error with the `http-errors` shape that asks not to be shown. */
function hiddenError(status: number, fields: Record<string, unknown> = {}): Error {
  return Object.assign(new Error('internal detail'), {
    status,
    statusCode: status,
    expose: false,
    ...fields
  })
}

describe('readRebuiltHiddenError', () => {
  it.each([
    ['a status with a text', 401, 'Unauthorized'],
    ['a status with none', 499, 'Internal server error']
  ])('reads the cause of the exception built for %s', (_name, status, text) => {
    const cause = hiddenError(status)

    expect(readRebuiltHiddenError(new HttpException(text, status, { cause }))).toBe(cause)
  })

  it.each([
    [
      'a subclass',
      new (class extends HttpException {})('Unauthorized', 401, { cause: hiddenError(401) })
    ],
    [
      'a message of the application',
      new HttpException('refused', 401, { cause: hiddenError(401) })
    ],
    ['no cause', new HttpException('Unauthorized', 401)],
    [
      'a cause that is no Error',
      new HttpException('Unauthorized', 401, {
        cause: { status: 401, statusCode: 401, expose: false }
      })
    ],
    [
      'an exposed cause',
      new HttpException('Unauthorized', 401, { cause: hiddenError(401, { expose: true }) })
    ],
    [
      'a cause of another status',
      new HttpException('Unauthorized', 401, { cause: hiddenError(401, { status: 403 }) })
    ],
    [
      'a cause of another statusCode',
      new HttpException('Unauthorized', 401, { cause: hiddenError(401, { statusCode: 403 }) })
    ],
    [
      'a server status',
      new HttpException('Internal Server Error', 500, { cause: hiddenError(500) })
    ]
  ])('reads nothing from %s', (_name, exception) => {
    expect(readRebuiltHiddenError(exception)).toBeUndefined()
  })

  it('reads nothing, without throwing, from an exception whose cause cannot be read', () => {
    const exception = new HttpException('Unauthorized', 401)
    Object.defineProperty(exception, 'cause', {
      get: () => {
        throw new Error('hostile')
      }
    })

    expect(readRebuiltHiddenError(exception)).toBeUndefined()
  })
})

describe('withoutParserText', () => {
  const parserError = (): Error =>
    Object.assign(new SyntaxError('Unexpected token in "X"'), {
      status: 400,
      expose: true,
      type: 'entity.parse.failed',
      body: 'X'
    })
  const cause = parserError()

  it.each([
    ['the error of the parser', parserError()],
    ['the exception the adapter rebuilds', new HttpException(cause.message, 400, { cause })],
    [
      'an exception that repeats the message of its cause',
      new BadRequestException(cause.message, { cause })
    ]
  ])('stands the fixed text in for %s', (_name, error) => {
    const loggable = withoutParserText(error)

    expect(loggable.message).toBe('request body could not be parsed')
    expect(loggable.stack).toBe('Error: request body could not be parsed')
    expect(Object.keys(loggable)).toEqual([])
    expect(loggable.cause).toBeUndefined()
  })

  it.each([
    ['an ordinary error', new Error('m')],
    [
      'an exposed client error of no known type',
      Object.assign(new Error('m'), { status: 413, expose: true })
    ],
    ['an exception of the application', new BadRequestException('refused', { cause })]
  ])('keeps %s', (_name, error) => {
    expect(withoutParserText(error)).toBe(error)
  })
})

describe('withoutParserText, on a value that cannot be read', () => {
  it('keeps it, without throwing', () => {
    const hostile = new Error('m')
    Object.defineProperty(hostile, 'type', {
      get: () => {
        throw new Error('hostile')
      }
    })

    expect(withoutParserText(hostile)).toBe(hostile)
  })
})

describe('linkWithoutParserText', () => {
  const parser = (): Error =>
    Object.assign(new SyntaxError('Unexpected token in "secret"'), {
      status: 400,
      expose: true,
      type: 'entity.parse.failed',
      body: 'secret'
    })

  // One parser error, alone or in a list, gives way to the fixed text.
  it('replaces a parser error, alone and as a member of a list', () => {
    const other = new Error('kept')

    const alone = linkWithoutParserText(parser()) as Error
    const list = linkWithoutParserText([other, parser(), 'text']) as unknown[]

    expect(alone.message).toBe('request body could not be parsed')
    expect(list).toHaveLength(3)
    expect(list[0]).toBe(other)
    expect((list[1] as Error).message).toBe('request body could not be parsed')
    expect(list[2]).toBe('text')
  })

  // Identity is kept, so the walk sees the objects the application built.
  it.each([
    ['another error', new Error('kept')],
    ['a list with no parser error', [new Error('kept'), 'text']],
    ['a plain object', { message: 'kept' }],
    ['text', 'kept'],
    ['nothing', undefined]
  ])('returns %s as it is', (_name, value) => {
    expect(linkWithoutParserText(value)).toBe(value)
  })

  // The members are what gets written, so a `map` of the list's own decides nothing.
  it('reads the members of a list by index', () => {
    const list = Object.assign([parser()], { map: (): string[] => [] })

    const written = linkWithoutParserText(list) as Error[]

    expect(written.map((error) => error.message)).toEqual(['request body could not be parsed'])
  })

  // A list that cannot be read is left to the walk, which guards its own reads.
  it('returns a list that cannot be read as it is', () => {
    const hostile = new Proxy([1], {
      get(): never {
        throw new Error('no')
      }
    })

    expect(linkWithoutParserText(hostile)).toBe(hostile)
  })
})

describe('linkWithoutParserText on a long list', () => {
  /** One pass over the list: the walk that follows reads it once more, and no more than that. */
  it('reads each member once', () => {
    let reads = 0
    const members = new Proxy(['a', 'b', 'c'], {
      get(target, key): unknown {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++
        return Reflect.get(target, key)
      }
    })

    expect(linkWithoutParserText(members)).toBe(members)
    expect(reads).toBe(3)
  })
})

describe('optionsWithoutParserText', () => {
  const parser = (): Error =>
    Object.assign(new SyntaxError('Unexpected token in "secret"'), {
      status: 400,
      expose: true,
      type: 'entity.parse.failed',
      body: 'secret'
    })

  // The cause gives way to the fixed text, and what else the options hold stays.
  it('replaces a parser error kept as the cause', () => {
    const written = optionsWithoutParserText({ cause: parser(), description: 'kept' }) as {
      cause: Error
      description: string
    }

    expect(written.cause.message).toBe('request body could not be parsed')
    expect(written.description).toBe('kept')
  })

  // Identity is kept, and a value that cannot be read is left to the walk.
  it.each([
    ['options with another cause', { cause: new Error('kept') }],
    ['options with no cause', { description: 'kept' }],
    ['text', 'kept'],
    ['nothing', undefined],
    [
      'options whose cause cannot be read',
      {
        get cause(): never {
          throw new Error('hostile')
        }
      }
    ]
  ])('returns %s as it is', (_name, value) => {
    expect(optionsWithoutParserText(value)).toBe(value)
  })
})
