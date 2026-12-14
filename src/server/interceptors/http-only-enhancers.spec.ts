/**
 * The enhancers outside HTTP: neither reads a request or a response; only the filter, on a ws
 * host, writes an entry.
 *
 * Layer: server/interceptors.
 */
import type { ArgumentsHost, CallHandler, ExecutionContext } from '@nestjs/common'
import { of } from 'rxjs'

import { HttpExceptionFilter } from '../filters/http-exception.filter'
import type { PinoLoggerService } from '../services/pino-logger.service'
import { resolveOptions } from '../config/resolve-options'

import { HttpLoggingInterceptor } from './http-logging.interceptor'

/** A logger double. */
function loggerDouble(): { logger: PinoLoggerService; calls: jest.Mock } {
  const calls = jest.fn()
  const logger = {
    error: calls,
    info: calls,
    infoStructured: calls,
    warnStructured: calls,
    errorStructured: calls
  } as unknown as PinoLoggerService
  return { logger, calls }
}

/** A context of `type` that fails the test if its HTTP side is asked for. */
function contextOf(type: string): ArgumentsHost & ExecutionContext {
  return {
    getType: () => type,
    switchToHttp: () => {
      throw new Error('switched to HTTP')
    }
  } as unknown as ArgumentsHost & ExecutionContext
}

// Resolved in a hook, so a resolver that refuses fails the tests and not the loading of the file.
let options: ReturnType<typeof resolveOptions>
beforeAll(() => {
  options = resolveOptions({ service: { name: 'unit', version: '0.0.0' } })
})

describe('HttpLoggingInterceptor outside HTTP', () => {
  it.each(['graphql', 'rpc', 'ws'])('forwards a %s call untouched', (type) => {
    const { logger, calls } = loggerDouble()
    const downstream = of('value')
    const next: CallHandler = { handle: () => downstream }

    const result = new HttpLoggingInterceptor(logger, options).intercept(contextOf(type), next)

    expect(result).toBe(downstream)
    expect(calls).not.toHaveBeenCalled()
  })
})

describe('HttpExceptionFilter outside HTTP', () => {
  it.each(['graphql', 'rpc'])('leaves a %s exception to Nest', (type) => {
    const { logger, calls } = loggerDouble()

    expect(() =>
      new HttpExceptionFilter(logger).catch(new Error('boom'), contextOf(type))
    ).not.toThrow()
    expect(calls).not.toHaveBeenCalled()
  })

  it('logs the exception of a ws host and returns, because a throw can end the process', () => {
    const { logger, calls } = loggerDouble()
    const exception = new Error('boom')

    expect(() => new HttpExceptionFilter(logger).catch(exception, contextOf('ws'))).not.toThrow()
    expect(calls.mock.calls).toEqual([[exception]])
  })
})
