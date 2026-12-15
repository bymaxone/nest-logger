/**
 * The contributor that describes this package to `@bymax-one/nest-core`.
 *
 * Layer: server. It is a singleton registered by `forRoot` and `forRootAsync`, marked with the key
 * core scans for. It reads the resolved options and looks the optional modules up by marker; it
 * performs no I/O and never throws.
 */
import { Inject, Injectable, SetMetadata } from '@nestjs/common'
import { DiscoveryService, ModuleRef } from '@nestjs/core'

import { LOGGER_OPTIONS_TOKEN } from '../constants/injection-tokens.constants'
import type { ResolvedBymaxLoggerModuleOptions } from '../interfaces/logger-module-options.interface'
import {
  BYMAX_LOGGER_CAPABILITIES,
  CAPABILITY_CONTRACT_VERSION,
  CAPABILITY_CONTRIBUTOR_METADATA
} from './capability-contract'
import type { ILoggerCapabilityContribution } from './capability-contract'
import {
  ADMIN_CAPABILITY_MARKER,
  EXCEPTIONS_CAPABILITY_MARKER,
  INGEST_CAPABILITY_MARKER,
  METRICS_CAPABILITY_MARKER,
  METRICS_CLASS_METADATA
} from './capability-markers'
import { PACKAGE_VERSION } from './package-version'

/** Whether a provider with this token exists anywhere in the application. */
function isRegistered(moduleRef: ModuleRef, marker: symbol): boolean {
  try {
    return moduleRef.get(marker, { strict: false }) === true
  } catch {
    return false
  }
}

/**
 * Whether the observability module is imported, or the application lists `LoggerMetricsContributor`
 * in a module of its own (the setup for a logger module that is not global): the class carries a
 * metadata key, and the discovery service, which `@bymax-one/nest-core` reads the same way, lists
 * every provider.
 */
function hasMetricsContributor(moduleRef: ModuleRef): boolean {
  if (isRegistered(moduleRef, METRICS_CAPABILITY_MARKER)) return true
  try {
    return moduleRef
      .get(DiscoveryService, { strict: false })
      .getProviders()
      .some(
        ({ metatype }) =>
          typeof metatype === 'function' &&
          Reflect.getMetadata(METRICS_CLASS_METADATA, metatype) === true
      )
  } catch {
    return false
  }
}

/**
 * Says which features of the logger are on. The names are constants; the values follow the
 * resolved options and what the application actually registered: the optional modules through the
 * markers they provide (`logger.metrics` also from the class `LoggerMetricsContributor` listed in
 * the application's own module), and `logger.exceptions` through the marker `forRoot` provides beside the
 * exception filter (so it reads false under `forRootAsync`, or when the application registers the
 * filter itself). `logger.otel` follows `otel.shouldAutoInjectTraceContext`. Only `logger.ingest`
 * is public.
 */
@SetMetadata(CAPABILITY_CONTRIBUTOR_METADATA, BYMAX_LOGGER_CAPABILITIES)
@Injectable()
export class LoggerCapabilitiesContributor {
  constructor(
    @Inject(LOGGER_OPTIONS_TOKEN) private readonly options: ResolvedBymaxLoggerModuleOptions,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef
  ) {}

  /**
   * The contribution `@bymax-one/nest-core` collects at bootstrap.
   *
   * @returns Plain data: one entry per declared name, no option value.
   */
  contributeCapabilities(): ILoggerCapabilityContribution {
    const { http, otel, destinations } = this.options
    return {
      contractVersion: CAPABILITY_CONTRACT_VERSION,
      package: '@bymax-one/nest-logger',
      version: PACKAGE_VERSION,
      capabilities: [
        { name: 'logger', isEnabled: true },
        { name: 'logger.http', isEnabled: http.isEnabled },
        {
          name: 'logger.exceptions',
          isEnabled: isRegistered(this.moduleRef, EXCEPTIONS_CAPABILITY_MARKER)
        },
        { name: 'logger.otel', isEnabled: otel.shouldAutoInjectTraceContext },
        { name: 'logger.destinations', isEnabled: destinations.length > 0 },
        {
          name: 'logger.ingest',
          isEnabled: isRegistered(this.moduleRef, INGEST_CAPABILITY_MARKER),
          isPublic: true
        },
        { name: 'logger.admin', isEnabled: isRegistered(this.moduleRef, ADMIN_CAPABILITY_MARKER) },
        { name: 'logger.metrics', isEnabled: hasMetricsContributor(this.moduleRef) }
      ]
    }
  }
}
