/**
 * Keeps the mounted ingest route out of the access log, which would otherwise write two entries for
 * every batch.
 *
 * Layer: ingest, http. The path is read at request time, after the application set its prefix.
 */
import { Inject, Injectable, RequestMethod } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'
import { ApplicationConfig } from '@nestjs/core'

import { LOGGER_ACCESS_LOG_EXCLUSIONS_TOKEN } from '@bymax-one/nest-logger'
import type { IAccessLogExclusions } from '@bymax-one/nest-logger'

import { BYMAX_LOGGER_INGEST_OPTIONS } from '../ingest.constants'
import type { ResolvedLoggerIngestOptions } from '../interfaces/ingest-options.interface'
import { BrowserIngestController } from './browser-ingest.controller'

/** A path as Express matches it by default: without regard to case or to a trailing slash. */
function comparable(path: string): string {
  return path.toLowerCase().replace(/\/$/, '')
}

/** Registers the exclusion of the ingest route. */
@Injectable()
export class IngestRouteExclusion implements OnModuleInit {
  constructor(
    @Inject(BYMAX_LOGGER_INGEST_OPTIONS) private readonly options: ResolvedLoggerIngestOptions,
    @Inject(LOGGER_ACCESS_LOG_EXCLUSIONS_TOKEN)
    private readonly exclusions: IAccessLogExclusions,
    @Inject(ApplicationConfig) private readonly application: ApplicationConfig
  ) {}

  onModuleInit(): void {
    if (BrowserIngestController.mountedAt !== this.options.path) {
      throw new Error(
        '[BymaxLoggerIngestModule] registered twice with different paths; mount the route once'
      )
    }
    this.exclusions.add({
      excludes: (method, path) => method === 'POST' && comparable(path) === this.served()
    })
  }

  /** The path the route is served at: under the global prefix, unless the prefix leaves it out. */
  private served(): string {
    const own = `/${this.options.path}`
    // As NestJS joins it: one trailing slash goes and every other slash stays.
    const prefix = this.application.getGlobalPrefix().replace(/\/$/, '')
    // NestJS tests the exclusions before it strips the slash of the handler's `/`.
    if (prefix === '' || this.isOutsidePrefix(`${own}/`)) return comparable(own)
    const joined = `${prefix}${own}`
    return comparable(joined.startsWith('/') ? joined : `/${joined}`)
  }

  /** As NestJS decides it for the `POST` handler of the route. */
  private isOutsidePrefix(path: string): boolean {
    const excluded = this.application.getGlobalPrefixOptions().exclude ?? []
    return excluded.some(
      ({ requestMethod, pathRegex }) =>
        [RequestMethod.POST, RequestMethod.ALL].includes(requestMethod) && pathRegex.test(path)
    )
  }
}
