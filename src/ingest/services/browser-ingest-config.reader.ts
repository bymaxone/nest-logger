/**
 * Reads the configuration in force. Kept apart from the ingest, so a host can grant the reading
 * without granting the writing.
 *
 * Layer: ingest, services.
 */
import { Inject, Injectable } from '@nestjs/common'

import { BYMAX_LOGGER_INGEST_OPTIONS } from '../ingest.constants'
import type { ResolvedLoggerIngestOptions } from '../interfaces/ingest-options.interface'
import type { BrowserIngestConfigView } from '../interfaces/ingest.interface'

/** The read side of the ingest. */
@Injectable()
export class BrowserIngestConfigReader {
  constructor(
    @Inject(BYMAX_LOGGER_INGEST_OPTIONS) private readonly options: ResolvedLoggerIngestOptions
  ) {}

  /**
   * @returns The resolved limits and sample rates; no secret, and of the limiter only whether one
   * was given.
   */
  describeConfig(): BrowserIngestConfigView {
    const { options } = this
    return {
      controller: options.controller,
      path: options.path,
      ...(options.allowedOrigins && { allowedOrigins: [...options.allowedOrigins] }),
      maxBodyBytes: options.maxBodyBytes,
      maxReportsPerBatch: options.maxReportsPerBatch,
      sampleRates: { ...options.sampleRates },
      rateLimit: {
        batchesPerMinute: options.batchesPerMinute,
        reportsPerMinute: options.reportsPerMinute
      },
      maxReportsPerSecond: options.maxReportsPerSecond,
      duplicateWindowSeconds: options.duplicateWindowSeconds,
      maxDuplicatesPerWindow: options.maxDuplicatesPerWindow,
      customLimiter: options.limiter !== undefined,
      clientKeyConfigured: options.clientKeySecret !== undefined
    }
  }
}
