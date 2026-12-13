/**
 * Verifies the Nest-style methods of PinoLoggerService write the fixed text of a body parser error,
 * without its body, whether it is the message or follows one.
 *
 * Layer: server/services, tests.
 */
import pino from 'pino'
import type { Logger } from 'pino'

import { PinoLoggerService } from './pino-logger.service'

const parserError = (): Error =>
  Object.assign(new SyntaxError('Unexpected token in "SECRET"'), {
    status: 400,
    expose: true,
    type: 'entity.parse.failed',
    body: 'SECRET'
  })

describe('PinoLoggerService, handed a body parser error', () => {
  let rawLogger: Logger
  let service: PinoLoggerService

  beforeEach(() => {
    rawLogger = pino({ enabled: false })
    service = new PinoLoggerService(rawLogger)
  })

  const expectFixedText = ([payload, text]: unknown[]): void => {
    const written = (payload as { err: Error }).err
    expect(written.message).toBe('request body could not be parsed')
    expect(written).not.toHaveProperty('body')
    expect(String(text)).not.toContain('SECRET')
  }

  // Both positions: as the message, and after one.
  it.each([
    ['as the message', (error: Error) => [error, 'ExceptionsHandler']],
    ['after a message', (error: Error) => ['request failed', error]]
  ])('error() writes the fixed text of one passed %s', (_name, args) => {
    const spy = jest.spyOn(rawLogger, 'error')
    const [message, ...rest] = args(parserError())

    service.error(message, ...rest)

    expect(spy.mock.calls).toHaveLength(1)
    expectFixedText(spy.mock.calls[0] ?? [])
  })

  // `log`, `warn`, `debug`, `verbose` and `fatal` share one path, apart from `error()`.
  it.each(['log', 'warn', 'debug', 'verbose', 'fatal'] as const)(
    '%s() writes the fixed text of one, as the message or after it',
    (method) => {
      const level = method === 'log' ? 'info' : method === 'verbose' ? 'trace' : method
      const spy = jest.spyOn(rawLogger, level)

      service[method](parserError())
      service[method]('request failed', parserError())

      expect(spy.mock.calls).toHaveLength(2)
      for (const call of spy.mock.calls) expectFixedText(call)
    }
  )
})
