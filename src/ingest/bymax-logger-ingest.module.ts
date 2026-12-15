/**
 * The browser report ingest module.
 *
 * Layer: ingest. It needs `BymaxLoggerModule` registered globally, whose logger it writes through.
 * The route is mounted only when asked for.
 */
import { Module } from '@nestjs/common'
import type {
  DynamicModule,
  InjectionToken,
  OptionalFactoryDependency,
  Provider
} from '@nestjs/common'

import { LOGGER_BROWSER_INGEST_TALLY_TOKEN } from '@bymax-one/nest-logger/shared'

import { INGEST_CAPABILITY_MARKER } from './capability-marker'
import { resolveIngestOptions } from './config/resolve-ingest-options'
import { BrowserIngestController } from './http/browser-ingest.controller'
import { IngestRouteExclusion } from './http/ingest-route-exclusion'
import { BYMAX_LOGGER_INGEST_OPTIONS } from './ingest.constants'
import type {
  BymaxLoggerIngestModuleOptions,
  ResolvedLoggerIngestOptions
} from './interfaces/ingest-options.interface'
import { BrowserIngestConfigReader } from './services/browser-ingest-config.reader'
import { BrowserIngestTally } from './services/browser-ingest-tally.service'
import { BrowserIngestService } from './services/browser-ingest.service'

/** Async wiring for {@link BymaxLoggerIngestModule.forRootAsync}. */
export interface BymaxLoggerIngestModuleAsyncOptions {
  /** Modules exporting whatever the factory injects. */
  imports?: DynamicModule['imports']
  /** Providers injected into the factory. */
  inject?: (InjectionToken | OptionalFactoryDependency)[]
  /** Builds the options; the rules of `forRoot` apply to its result. */
  useFactory: (
    ...args: never[]
  ) =>
    | Omit<BymaxLoggerIngestModuleOptions, 'controller' | 'path' | 'isGlobal'>
    | Promise<Omit<BymaxLoggerIngestModuleOptions, 'controller' | 'path' | 'isGlobal'>>
  /** Mount the route. Decided before the factory runs; default `false`. */
  controller?: boolean
  /** The path of the mounted route. Decided before the factory runs. */
  path?: string
  /** Register globally. Decided before the factory runs; default `false`. */
  isGlobal?: boolean
}

const SERVICES = [BrowserIngestService, BrowserIngestConfigReader]

/** Lets the base module's capability contributor see that this module is imported. */
const MARKER: Provider = { provide: INGEST_CAPABILITY_MARKER, useValue: true }

/** The counts, which `/observability` looks up in the application. */
const TALLY: Provider = { provide: LOGGER_BROWSER_INGEST_TALLY_TOKEN, useClass: BrowserIngestTally }

/** The route is a property of the class in NestJS, so it is set when the module is registered. */
function registration(
  route: { controller: boolean; path: string },
  isGlobal: boolean,
  options: Provider
): DynamicModule {
  if (route.controller) BrowserIngestController.mountAt(route.path)
  return {
    module: BymaxLoggerIngestModule,
    global: isGlobal,
    controllers: route.controller ? [BrowserIngestController] : [],
    providers: [
      options,
      TALLY,
      MARKER,
      ...SERVICES,
      ...(route.controller ? [IngestRouteExclusion] : [])
    ],
    exports: [...SERVICES]
  }
}

/** The ingest of browser reports into the application's log. */
@Module({})
export class BymaxLoggerIngestModule {
  /**
   * Registers the ingest with statically known options, validated here.
   *
   * @param options - Everything is optional.
   * @returns The dynamic module.
   * @throws {InvalidLoggerIngestOptionError} Naming the option, never its value.
   */
  static forRoot(options: BymaxLoggerIngestModuleOptions = {}): DynamicModule {
    const resolved = resolveIngestOptions(options)
    return registration(resolved, options.isGlobal === true, {
      provide: BYMAX_LOGGER_INGEST_OPTIONS,
      useValue: resolved
    })
  }

  /**
   * Registers the ingest with options built asynchronously; validation runs inside the factory.
   *
   * @param options - Factory wiring plus the synchronous `controller`, `path` and `isGlobal`.
   * @returns The dynamic module.
   */
  static forRootAsync(options: BymaxLoggerIngestModuleAsyncOptions): DynamicModule {
    const { controller = false, path = 'client-reports' } = options
    const route = resolveIngestOptions({ controller, path })
    return {
      ...registration(route, options.isGlobal === true, {
        provide: BYMAX_LOGGER_INGEST_OPTIONS,
        inject: options.inject ?? [],
        useFactory: async (...args: never[]): Promise<ResolvedLoggerIngestOptions> =>
          resolveIngestOptions({ ...(await options.useFactory(...args)), controller, path })
      }),
      imports: options.imports ?? []
    }
  }
}
