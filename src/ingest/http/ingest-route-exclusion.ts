/**
 * Keeps the mounted ingest route out of the access log, which would otherwise write two entries for
 * every batch.
 *
 * Layer: ingest, http. The path is read at request time, after the application set its prefix.
 */
import { Inject, Injectable } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'
import { ApplicationConfig } from '@nestjs/core'

import { LOGGER_ACCESS_LOG_EXCLUSIONS_TOKEN } from '@bymax-one/nest-logger'
import type { IAccessLogExclusions } from '@bymax-one/nest-logger'

import { BYMAX_LOGGER_INGEST_OPTIONS } from '../ingest.constants'
import type { ResolvedLoggerIngestOptions } from '../interfaces/ingest-options.interface'

/** A path as Express matches it by default: without regard to case or to a trailing slash. */
function comparable(path: string): string {
  const lower = path.toLowerCase()
  return lower.length > 1 && lower.endsWith('/') ? lower.slice(0, -1) : lower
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
    this.exclusions.add({
      excludes: (method, path) => method === 'POST' && this.routes().includes(comparable(path))
    })
  }

  /** The paths the route can be served at: under the global prefix, or out of it if excluded. */
  private routes(): string[] {
    const own = comparable(`/${this.options.path}`)
    const prefix = this.application.getGlobalPrefix().replace(/^\/+|\/+$/g, '')
    if (prefix === '') return [own]
    const under = comparable(`/${prefix}${own}`)
    const excluded = this.application.getGlobalPrefixOptions().exclude ?? []
    return excluded.length > 0 ? [under, own] : [under]
  }
}
