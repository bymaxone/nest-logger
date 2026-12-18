/**
 * Validates the ingest options once, at registration.
 *
 * Layer: ingest, config. A refusal names the option and never its value.
 */
import type { ClientReportKind } from '@bymax-one/nest-logger'
import { CLIENT_REPORT_KINDS } from '@bymax-one/nest-logger/shared'

import { INGEST_LIMITS } from '../ingest.constants'
import type {
  BymaxLoggerIngestModuleOptions,
  ResolvedLoggerIngestOptions
} from '../interfaces/ingest-options.interface'

/** Path segments of literal characters: no parameter, wildcard, query or empty segment. */
const ROUTE_PATH = /^[A-Za-z0-9._~-]+(\/[A-Za-z0-9._~-]+)*$/

/** The error of an option that is not acceptable. */
export class InvalidLoggerIngestOptionError extends Error {
  constructor(option: string) {
    super(`[BymaxLoggerIngestModule] options.${option} is not valid`)
    this.name = 'InvalidLoggerIngestOptionError'
  }
}

function refuseUnless(condition: boolean, option: string): void {
  if (!condition) throw new InvalidLoggerIngestOptionError(option)
}

function integer(
  value: number | undefined,
  fallback: number,
  [min, max]: readonly [number, number],
  option: string
): number {
  if (value === undefined) return fallback
  refuseUnless(Number.isInteger(value) && value >= min && value <= max, option)
  return value
}

function rate(value: number | undefined, fallback: number, option: string): number {
  if (value === undefined) return fallback
  refuseUnless(Number.isFinite(value) && value >= 0 && value <= 1, option)
  return value
}

function isOrigin(value: unknown): boolean {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value
  } catch {
    return false
  }
}

function origins(value: readonly string[] | undefined): readonly string[] | undefined {
  if (value === undefined) return undefined
  refuseUnless(Array.isArray(value) && value.length > 0 && value.every(isOrigin), 'allowedOrigins')
  return Object.freeze([...value])
}

function secret(value: string | Uint8Array | undefined): Uint8Array | undefined {
  if (value === undefined) return undefined
  refuseUnless(typeof value === 'string' || value instanceof Uint8Array, 'clientKeySecret')
  const bytes = Buffer.from(value)
  refuseUnless(bytes.length >= INGEST_LIMITS.clientKeySecretBytes, 'clientKeySecret')
  return bytes
}

function sampleRates(
  value: Partial<Record<ClientReportKind, number>> = {}
): Readonly<Record<ClientReportKind, number>> {
  refuseUnless(
    Object.keys(value).every((key) => (CLIENT_REPORT_KINDS as readonly string[]).includes(key)),
    'sampleRates'
  )
  return Object.freeze({
    error: rate(value.error, 1, 'sampleRates.error'),
    contract_violation: rate(value.contract_violation, 1, 'sampleRates.contract_violation'),
    web_vital: rate(value.web_vital, 0.1, 'sampleRates.web_vital')
  })
}

/** The per-client budgets and the ceiling of the process. */
function rates(
  options: BymaxLoggerIngestModuleOptions
): Pick<
  ResolvedLoggerIngestOptions,
  'batchesPerMinute' | 'reportsPerMinute' | 'maxReportsPerSecond'
> {
  const { batchesPerMinute, reportsPerMinute } = options.rateLimit ?? {}
  return {
    batchesPerMinute: integer(batchesPerMinute, 12, [1, 600], 'rateLimit.batchesPerMinute'),
    reportsPerMinute: integer(reportsPerMinute, 60, [1, 6000], 'rateLimit.reportsPerMinute'),
    maxReportsPerSecond: integer(
      options.maxReportsPerSecond,
      10,
      [1, 10_000],
      'maxReportsPerSecond'
    )
  }
}

/**
 * Validates the options and fills every bound.
 *
 * @param options - What the host passed.
 * @returns The options with every bound set.
 * @throws {InvalidLoggerIngestOptionError} Naming the first option that is not acceptable.
 */
export function resolveIngestOptions(
  options: BymaxLoggerIngestModuleOptions
): ResolvedLoggerIngestOptions {
  refuseUnless(typeof options === 'object' && options !== null, 'options')
  const { path = 'client-reports', limiter, random = Math.random } = options
  refuseUnless(typeof path === 'string' && ROUTE_PATH.test(path), 'path')
  refuseUnless(limiter === undefined || typeof limiter.consume === 'function', 'limiter')
  refuseUnless(typeof random === 'function', 'random')
  const clientKeySecret = secret(options.clientKeySecret)
  refuseUnless(limiter === undefined || clientKeySecret !== undefined, 'clientKeySecret')
  const maxReportsPerBatch = integer(options.maxReportsPerBatch, 20, [1, 50], 'maxReportsPerBatch')
  const limits = rates(options)
  // A batch is admitted whole or not at all, so a smaller budget could never admit the batch it caps.
  if (limits.reportsPerMinute < maxReportsPerBatch) {
    const error = new InvalidLoggerIngestOptionError('rateLimit.reportsPerMinute')
    error.message = `${error.message}: it must be at least options.maxReportsPerBatch (${limits.reportsPerMinute} < ${maxReportsPerBatch})`
    throw error
  }
  return Object.freeze({
    controller: options.controller === true,
    path,
    allowedOrigins: origins(options.allowedOrigins),
    maxBodyBytes: integer(options.maxBodyBytes, 65_536, [1024, 262_144], 'maxBodyBytes'),
    maxReportsPerBatch,
    sampleRates: sampleRates(options.sampleRates),
    ...limits,
    duplicateWindowSeconds: integer(
      options.duplicateWindowSeconds,
      60,
      [0, 3600],
      'duplicateWindowSeconds'
    ),
    maxDuplicatesPerWindow: integer(
      options.maxDuplicatesPerWindow,
      3,
      [1, 1000],
      'maxDuplicatesPerWindow'
    ),
    limiter,
    clientKeySecret,
    random
  })
}
