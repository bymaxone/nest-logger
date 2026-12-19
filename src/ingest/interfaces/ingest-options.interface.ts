/**
 * The options of the ingest module.
 *
 * Layer: ingest, interfaces.
 */
import type { ClientReportKind } from '@bymax-one/nest-logger'

import type { IBrowserIngestLimiter } from './limiter.interface'

/** Everything is optional. */
export interface BymaxLoggerIngestModuleOptions {
  /** Mount `BrowserIngestController`. Default `false`. */
  controller?: boolean
  /** The path of the mounted route, after the global prefix. Default `client-reports`. */
  path?: string
  /** The origins that may post, exact. Default: the origin of the request's own `Host`. */
  allowedOrigins?: readonly string[]
  /** The largest body read, 1024 to 262144. Default 65536. */
  maxBodyBytes?: number
  /** The most reports one batch holds, 1 to 50. Default 20. */
  maxReportsPerBatch?: number
  /** The share of reports kept, by kind, 0 to 1. Default 1, 1 and 0.1. */
  sampleRates?: Partial<Record<ClientReportKind, number>>
  rateLimit?: {
    /** Per client, 1 to 600. Default 12. */
    batchesPerMinute?: number
    /** Per client, 1 to 6000. Default 60. */
    reportsPerMinute?: number
  }
  /**
   * The ceiling for the whole process, 1 to 10000. Default 50, so that a default batch of 20 fits.
   * A ceiling below `maxReportsPerBatch` drops the excess of every full batch.
   */
  maxReportsPerSecond?: number
  /** The window of duplicate errors, 0 to 3600. `0` disables. Default 60. */
  duplicateWindowSeconds?: number
  /** How often one error of one client is logged per window, 1 to 1000. Default 3. */
  maxDuplicatesPerWindow?: number
  /** A limiter shared across instances. Default: in memory. Needs `clientKeySecret`. */
  limiter?: IBrowserIngestLimiter
  /** The key of the client hash, at least 16 bytes. Default: random, per process. */
  clientKeySecret?: string | Uint8Array
  /** The source of sampling, `[0, 1)`. Default `Math.random`. */
  random?: () => number
  /** Register the module globally. Default `false`. */
  isGlobal?: boolean
}

/** The options with every bound set. */
export interface ResolvedLoggerIngestOptions {
  readonly controller: boolean
  readonly path: string
  readonly allowedOrigins: readonly string[] | undefined
  readonly maxBodyBytes: number
  readonly maxReportsPerBatch: number
  readonly sampleRates: Readonly<Record<ClientReportKind, number>>
  readonly batchesPerMinute: number
  readonly reportsPerMinute: number
  readonly maxReportsPerSecond: number
  readonly duplicateWindowSeconds: number
  readonly maxDuplicatesPerWindow: number
  readonly limiter: IBrowserIngestLimiter | undefined
  readonly clientKeySecret: Uint8Array | undefined
  readonly random: () => number
}
