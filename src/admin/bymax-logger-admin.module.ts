/**
 * The log query module.
 *
 * Layer: admin. Registers the read-only services over a log store. Deliberately not global by
 * default: a read surface over logs is privileged and is wired where it is used. It needs no other
 * module, and no route: the host decides who may call the services and under which path.
 */
import { Module } from '@nestjs/common'
import type { DynamicModule, InjectionToken, OptionalFactoryDependency } from '@nestjs/common'

import { BYMAX_LOGGER_ADMIN_OPTIONS } from './admin.constants'
import { ADMIN_CAPABILITY_MARKER } from './capability-marker'
import { resolveAdminOptions } from './config/resolve-admin-options'
import type { BymaxLoggerAdminModuleOptions } from './interfaces/admin-options.interface'
import { LogQueryService } from './services/log-query.service'

/** Async wiring for {@link BymaxLoggerAdminModule.forRootAsync}. */
export interface BymaxLoggerAdminModuleAsyncOptions {
  /** Modules exporting whatever the factory injects. */
  imports?: DynamicModule['imports']
  /** Providers injected into the factory. */
  inject?: (InjectionToken | OptionalFactoryDependency)[]
  /** Builds the options; the rules of `forRoot` apply to its result. */
  useFactory: (
    ...args: never[]
  ) => BymaxLoggerAdminModuleOptions | Promise<BymaxLoggerAdminModuleOptions>
  /** Register globally. Decided before the factory runs; default `false`. */
  isGlobal?: boolean
}

const SERVICES = [LogQueryService]

/** Lets the base module's capability contributor see that this module is imported. */
const MARKER = { provide: ADMIN_CAPABILITY_MARKER, useValue: true }

/** Read-only queries over the log store. */
@Module({})
export class BymaxLoggerAdminModule {
  /**
   * Registers the services with statically known options, validated here.
   *
   * @param options - Everything is optional; with no `storeUrl` every read answers `logger.not_configured`.
   * @returns The dynamic module.
   * @throws {InvalidLoggerAdminOptionError} Naming the option, never its value.
   */
  static forRoot(options: BymaxLoggerAdminModuleOptions = {}): DynamicModule {
    const resolved = resolveAdminOptions(options)
    return {
      module: BymaxLoggerAdminModule,
      global: resolved.isGlobal,
      providers: [{ provide: BYMAX_LOGGER_ADMIN_OPTIONS, useValue: resolved }, ...SERVICES, MARKER],
      exports: [BYMAX_LOGGER_ADMIN_OPTIONS, ...SERVICES]
    }
  }

  /**
   * Registers the services with options built asynchronously; validation runs inside the factory.
   *
   * @param options - Factory wiring plus the synchronous `isGlobal`.
   * @returns The dynamic module.
   */
  static forRootAsync(options: BymaxLoggerAdminModuleAsyncOptions): DynamicModule {
    return {
      module: BymaxLoggerAdminModule,
      global: options.isGlobal ?? false,
      imports: options.imports ?? [],
      providers: [
        {
          provide: BYMAX_LOGGER_ADMIN_OPTIONS,
          inject: options.inject ?? [],
          useFactory: async (...args: never[]): Promise<ReturnType<typeof resolveAdminOptions>> =>
            resolveAdminOptions(await options.useFactory(...args))
        },
        ...SERVICES,
        MARKER
      ],
      exports: [BYMAX_LOGGER_ADMIN_OPTIONS, ...SERVICES]
    }
  }
}
