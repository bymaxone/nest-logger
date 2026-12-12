/**
 * Pins that the logger injection decorator records an optional context label as parameter metadata under a stable key and injects the logger service through DI.
 * Layer: server/decorators, tests.
 */
import 'reflect-metadata'

import { Injectable } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import pino from 'pino'

import { INJECT_LOGGER_CONTEXT_METADATA_KEY, InjectLogger } from './inject-logger.decorator'
import { getContextLoggerToken } from './inject-logger.provider'
import { PinoLoggerService } from '../services/pino-logger.service'

describe('InjectLogger', () => {
  /*
   * When a context label is supplied it must be recorded under the param-slot
   * metadata key (`<propertyKey>:<index>`), which a `LoggerContextInterceptor`
   * reads to auto-apply setContext(). Constructor params have an undefined propertyKey → 'undefined:0'.
   */
  it('records the context label as metadata when provided', () => {
    class WithContext {
      constructor(@InjectLogger('UsersService') readonly logger: PinoLoggerService) {}
    }

    expect(
      Reflect.getMetadata(INJECT_LOGGER_CONTEXT_METADATA_KEY, WithContext, 'undefined:0')
    ).toBe('UsersService')
  })

  /*
   * Without a context label no metadata may be written — covers the
   * `context !== undefined` false branch and proves the decorator stays a pure
   * @Inject convenience when unparameterized.
   */
  it('records no context metadata when omitted', () => {
    class WithoutContext {
      constructor(@InjectLogger() readonly logger: PinoLoggerService) {}
    }

    expect(
      Reflect.getMetadata(INJECT_LOGGER_CONTEXT_METADATA_KEY, WithoutContext, 'undefined:0')
    ).toBeUndefined()
  })

  /*
   * The decorator must actually wire @Inject(PinoLoggerService): a DI resolution
   * of a class using @InjectLogger() must receive the registered logger instance.
   */
  it('injects the PinoLoggerService instance via DI', async () => {
    const stub = new PinoLoggerService(pino({ enabled: false }))

    @Injectable()
    class Consumer {
      constructor(@InjectLogger() readonly logger: PinoLoggerService) {}
    }

    const moduleRef = await Test.createTestingModule({
      providers: [Consumer, { provide: PinoLoggerService, useValue: stub }]
    }).compile()

    expect(moduleRef.get(Consumer).logger).toBe(stub)
  })

  /*
   * With a context the injection must name that context's own token. The class is declared inside
   * the case so the decorator runs while the case does.
   */
  it('injects the logger registered for the context', async () => {
    const root = new PinoLoggerService(pino({ enabled: false }))
    const child = new PinoLoggerService(pino({ enabled: false }))

    @Injectable()
    class Consumer {
      constructor(@InjectLogger('BillingService') readonly logger: PinoLoggerService) {}
    }

    const moduleRef = await Test.createTestingModule({
      providers: [
        Consumer,
        { provide: PinoLoggerService, useValue: root },
        { provide: getContextLoggerToken('BillingService'), useValue: child }
      ]
    }).compile()

    expect(moduleRef.get(Consumer).logger).toBe(child)
  })

  /*
   * The metadata key is part of the public contract and must remain stable;
   * a rename would silently break context auto-application.
   */
  it('exposes a stable metadata key', () => {
    expect(INJECT_LOGGER_CONTEXT_METADATA_KEY).toBe('bymax_logger:context')
  })
})
