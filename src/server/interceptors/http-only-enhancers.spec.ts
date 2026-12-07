/**
 * The enhancers outside HTTP: neither reads a request or a response, nor writes an entry.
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

const options = resolveOptions({ service: { name: 'unit', version: '0.0.0' } })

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

  it('throws the exception of a ws host again, the same value', () => {
    const { logger, calls } = loggerDouble()
    const exception = new Error('boom')
    let thrown: unknown

    try {
      new HttpExceptionFilter(logger).catch(exception, contextOf('ws'))
    } catch (error: unknown) {
      thrown = error
    }

    expect(thrown).toBe(exception)
    expect(calls).not.toHaveBeenCalled()
  })
})
