/**
 * Covers BymaxLoggerModule.forRootAsync and asyncHttpInterceptorProvider: options resolved through
 * useFactory, useClass and useExisting, the isGlobal flag, and the interceptor chosen when http
 * logging is enabled or disabled.
 * Layer: server, tests.
 */
import { Module } from '@nestjs/common'
import type { FactoryProvider } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import pino from 'pino'

import { RESERVED_LOG_KEYS } from '../shared/constants/reserved-log-keys.constants'

import { applyDefaults } from './config/default-options'
import { LOGGER_OPTIONS_TOKEN } from './constants/injection-tokens.constants'
import { HttpLoggingInterceptor } from './interceptors/http-logging.interceptor'
import { PassThroughInterceptor } from './interceptors/passthrough.interceptor'
import type {
  BymaxLoggerModuleOptions,
  BymaxLoggerModuleOptionsFactory,
  ResolvedBymaxLoggerModuleOptions
} from './interfaces/logger-module-options.interface'
import { asyncHttpInterceptorProvider, BymaxLoggerModule } from './logger.module'
import { LogContextService } from './services/log-context.service'
import { PinoLoggerService } from './services/pino-logger.service'

const service = { name: 'app', version: '1.0.0' }
const CONFIG_TOKEN = Symbol('TEST_CONFIG')

/** Stub module exporting a config value so the async factory can inject it. */
@Module({
  providers: [{ provide: CONFIG_TOKEN, useValue: { level: 'warn' as const } }],
  exports: [CONFIG_TOKEN]
})
class ConfigStubModule {}

/** Factory class exercising the `useClass` async path. */
class LoggerOptionsFactory implements BymaxLoggerModuleOptionsFactory {
  createLoggerOptions(): BymaxLoggerModuleOptions {
    return { service, level: 'error' }
  }
}

describe('BymaxLoggerModule.forRootAsync', () => {
  // Silence + capture the bootstrap log across the suite.
  let infoSpy: ReturnType<typeof jest.spyOn>

  beforeEach(() => {
    infoSpy = jest.spyOn(PinoLoggerService.prototype, 'info').mockImplementation(() => undefined)
  })

  /*
   * The basic useFactory path must resolve options, provide the core services,
   * expose RESOLVED (defaulted) options, and emit the bootstrap log once after
   * resolution — the headline async contract.
   */
  it('resolves via useFactory, provides services, and bootstraps once', async () => {
    const ref = await Test.createTestingModule({
      imports: [BymaxLoggerModule.forRootAsync({ useFactory: () => ({ service }) })]
    }).compile()
    // Bootstrap entries come from `DestinationRegistry.onModuleInit`, so they are
    // emitted by `init()` (which runs the lifecycle hooks), not by `compile()`.
    await ref.init()

    expect(ref.get(PinoLoggerService, { strict: false })).toBeInstanceOf(PinoLoggerService)
    expect(ref.get(LogContextService, { strict: false })).toBeInstanceOf(LogContextService)

    const options = ref.get<ResolvedBymaxLoggerModuleOptions>(LOGGER_OPTIONS_TOKEN, {
      strict: false
    })
    expect(options.http.tenantIdHeader).toBe('x-tenant-id')

    const bootstrapCalls = infoSpy.mock.calls.filter(
      (call: unknown[]) => call[0] === RESERVED_LOG_KEYS.LOGGER_BOOTSTRAP_OK
    )
    expect(bootstrapCalls).toHaveLength(1)
    await ref.close()
  })

  /*
   * An async (Promise-returning) factory must be awaited before the Pino
   * instance is built.
   */
  it('awaits a Promise-returning useFactory', async () => {
    const ref = await Test.createTestingModule({
      imports: [BymaxLoggerModule.forRootAsync({ useFactory: () => Promise.resolve({ service }) })]
    }).compile()
    expect(ref.get(PinoLoggerService, { strict: false })).toBeInstanceOf(PinoLoggerService)
    await ref.close()
  })

  /*
   * `inject` + `imports` must propagate so the factory receives dependencies
   * resolved from an imported module.
   */
  it('passes injected dependencies from an imported module to the factory', async () => {
    const ref = await Test.createTestingModule({
      imports: [
        BymaxLoggerModule.forRootAsync({
          imports: [ConfigStubModule],
          inject: [CONFIG_TOKEN],
          useFactory: (config: { level: 'warn' }) => ({ service, level: config.level })
        })
      ]
    }).compile()
    const options = ref.get<ResolvedBymaxLoggerModuleOptions>(LOGGER_OPTIONS_TOKEN, {
      strict: false
    })
    expect(options.level).toBe('warn')
    await ref.close()
  })

  /*
   * The `useClass` path must instantiate the factory class and call
   * `createLoggerOptions()`.
   */
  it('resolves options via useClass', async () => {
    const ref = await Test.createTestingModule({
      imports: [BymaxLoggerModule.forRootAsync({ useClass: LoggerOptionsFactory })]
    }).compile()
    const options = ref.get<ResolvedBymaxLoggerModuleOptions>(LOGGER_OPTIONS_TOKEN, {
      strict: false
    })
    expect(options.level).toBe('error')
    await ref.close()
  })

  /*
   * The `useExisting` path must reuse a factory provider already present in the
   * DI graph (supplied here via an imported module).
   */
  it('resolves options via useExisting', async () => {
    @Module({ providers: [LoggerOptionsFactory], exports: [LoggerOptionsFactory] })
    class ExistingFactoryModule {}

    const ref = await Test.createTestingModule({
      imports: [
        BymaxLoggerModule.forRootAsync({
          imports: [ExistingFactoryModule],
          useExisting: LoggerOptionsFactory
        })
      ]
    }).compile()
    const options = ref.get<ResolvedBymaxLoggerModuleOptions>(LOGGER_OPTIONS_TOKEN, {
      strict: false
    })
    expect(options.level).toBe('error')
    await ref.close()
  })

  /*
   * isGlobal must default to true on the async path too, matching forRoot, so a
   * single forRootAsync import exposes the logger app-wide.
   */
  it('is global by default on the async path', () => {
    const dynamic = BymaxLoggerModule.forRootAsync({ useFactory: () => ({ service }) })
    expect(dynamic.global).toBe(true)
  })

  /*
   * Consumers must be able to scope the async module locally via isGlobal: false
   * (the async counterpart of the forRoot isGlobal test).
   */
  it('honors isGlobal: false on the async path', () => {
    const dynamic = BymaxLoggerModule.forRootAsync({
      isGlobal: false,
      useFactory: () => ({ service })
    })
    expect(dynamic.global).toBe(false)
  })
})

describe('asyncHttpInterceptorProvider (async HTTP gate)', () => {
  // A real but silent Pino instance avoids fabricating a Logger mock (cast-free). Built in a hook,
  // not in the describe body: a throw here then fails the cases of this block instead of the file.
  let logger: PinoLoggerService
  beforeAll(() => {
    logger = new PinoLoggerService(pino({ enabled: false }))
  })

  /*
   * When http.isEnabled resolves true on the async path, the global interceptor
   * slot must hold the REAL HttpLoggingInterceptor — giving forRootAsync access-log
   * parity with the sync forRoot.
   */
  it('resolves the real HttpLoggingInterceptor when http is enabled', () => {
    const provider = asyncHttpInterceptorProvider() as FactoryProvider
    const interceptor = provider.useFactory(
      applyDefaults({ service, http: { isEnabled: true } }),
      logger
    )
    expect(interceptor).toBeInstanceOf(HttpLoggingInterceptor)
  })

  /*
   * When http logging is disabled, the slot must hold a transparent pass-through
   * (not the real interceptor) so the always-registered slot adds no behavior.
   */
  it('resolves a transparent pass-through when http is disabled', () => {
    const provider = asyncHttpInterceptorProvider() as FactoryProvider
    const interceptor = provider.useFactory(applyDefaults({ service }), logger)
    expect(interceptor).toBeInstanceOf(PassThroughInterceptor)
  })
})
