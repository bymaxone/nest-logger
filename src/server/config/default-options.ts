/**
 * Defaults merger for `BymaxLoggerModuleOptions`.
 *
 * Layer: server/config — produces the frozen options snapshot that every
 * other runtime layer reads. Spread-merges consumer overrides with
 * `DEFAULT_HTTP` and `DEFAULT_OTEL`, applies the `otel.fieldFormat`
 * snake_case shortcut, and deep-freezes the result (top-level plus `service`,
 * `serializers`, `http`, `otel`, `excludePaths`, `redactPaths`, `destinations`)
 * so per-request handlers cannot corrupt the shared runtime snapshot.
 */
import { DEFAULT_EXCLUDE_PATHS, DEFAULT_HTTP_ENABLED } from '../constants/default-http.constants'
import {
  DEFAULT_DRAIN_TIMEOUT_MS,
  DEFAULT_HOOK_TIMEOUT_MS,
  DEFAULT_QUEUE_MAX_BYTES,
  DEFAULT_SHUTDOWN_TIMEOUT_MS
} from '../constants/lifecycle-timeouts.constants'
import type {
  BymaxLoggerModuleOptions,
  OtelOptions,
  ResolvedBymaxLoggerModuleOptions,
  ResolvedHttpOptions,
  ShutdownOptions
} from '../interfaces/logger-module-options.interface'
import { dropUnsetOptions } from './drop-unset-options'

const DEFAULT_HTTP: ResolvedHttpOptions = {
  isEnabled: DEFAULT_HTTP_ENABLED,
  shouldCaptureExceptions: true,
  shouldGenerateRequestId: true,
  excludePaths: DEFAULT_EXCLUDE_PATHS,
  secretPathSegments: [],
  tenantIdHeader: 'x-tenant-id',
  tenantIdResolver: undefined
}

/** The shutdown group with its defaults; the default drain is never longer than the total. */
function resolveShutdown(given: ShutdownOptions | undefined): Required<ShutdownOptions> {
  const timeoutMs = given?.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS
  return Object.freeze({
    timeoutMs,
    drainTimeoutMs: given?.drainTimeoutMs ?? Math.min(DEFAULT_DRAIN_TIMEOUT_MS, timeoutMs)
  })
}

const DEFAULT_OTEL: Required<OtelOptions> = {
  shouldAutoInjectTraceContext: true,
  fieldFormat: 'camelCase',
  traceIdField: 'traceId',
  spanIdField: 'spanId',
  traceFlagsField: 'traceFlags'
}

/** Default per-entry byte ceiling (64 KiB) before the truncation gate trips. */
const DEFAULT_MAX_ENTRY_SIZE_BYTES = 65_536

/**
 * Apply the `fieldFormat` shortcut on top of the merged OTel options.
 *
 * Snake-case shortcut maps `traceId` / `spanId` / `traceFlags` to the OTel
 * Logs Data Model wire format. Individual `*Field` overrides supplied by the
 * consumer always win — the shortcut only fills the gaps.
 */
function applyOtelFieldFormat(
  merged: Required<OtelOptions>,
  user: Partial<OtelOptions> | undefined
): Required<OtelOptions> {
  if (merged.fieldFormat === 'snake_case') {
    return {
      ...merged,
      traceIdField: user?.traceIdField ?? 'trace_id',
      spanIdField: user?.spanIdField ?? 'span_id',
      traceFlagsField: user?.traceFlagsField ?? 'trace_flags'
    }
  }
  return merged
}

/**
 * Merge consumer options with library defaults.
 *
 * Returns a deep-frozen view of the options bag — the top-level object plus
 * `service`, `serializers`, `http`, `otel`, `excludePaths`, `redactPaths`, and
 * `destinations` are all frozen so per-request handlers cannot corrupt the
 * shared runtime snapshot.
 *
 * @param given — Raw options as supplied to `BymaxLoggerModule.forRoot()`.
 * @returns Frozen, fully-defaulted options ready for runtime consumption.
 */
export function applyDefaults(given: BymaxLoggerModuleOptions): ResolvedBymaxLoggerModuleOptions {
  const options = dropUnsetOptions(given)
  const isProduction = process.env['NODE_ENV'] === 'production'

  const http: ResolvedHttpOptions = { ...DEFAULT_HTTP, ...(options.http ?? {}) }
  const otel: Required<OtelOptions> = applyOtelFieldFormat(
    { ...DEFAULT_OTEL, ...(options.otel ?? {}) },
    options.otel
  )

  const merged: ResolvedBymaxLoggerModuleOptions = {
    service: Object.freeze(
      Object.assign(Object.create(null) as typeof options.service, options.service)
    ),
    level: options.level ?? (isProduction ? 'info' : 'debug'),
    isGlobal: options.isGlobal ?? true,
    shouldUseAsNestLogger: options.shouldUseAsNestLogger ?? true,
    redactPaths: Object.freeze([...(options.redactPaths ?? [])]),
    redactStrategy: options.redactStrategy ?? 'names',
    // `'nested'` keeps the shape every existing consumer already queries.
    resourceFormat: options.resourceFormat ?? 'nested',
    // `??` rather than `||`: `false` is a meaningful value here (emit nothing)
    // and `||` would silently replace it with the default.
    eventNameField: options.eventNameField ?? 'event.name',
    // `'pino'` by default: the semconv attributes are additive value, but the
    // legacy shape is what existing dashboards and alerts already query.
    errorFormat: options.errorFormat ?? 'pino',
    redactCensor: options.redactCensor ?? '[REDACTED]',
    shouldDisableDefaultRedact: options.shouldDisableDefaultRedact ?? false,
    destinations: Object.freeze([...(options.destinations ?? [])]),
    http: Object.freeze({
      ...http,
      excludePaths: Object.freeze([...http.excludePaths]),
      secretPathSegments: Object.freeze([...http.secretPathSegments])
    }),
    otel: Object.freeze(otel),
    maxEntrySizeBytes: options.maxEntrySizeBytes ?? DEFAULT_MAX_ENTRY_SIZE_BYTES,
    maxStringLength: options.maxStringLength,
    destinationHookTimeoutMs: options.destinationHookTimeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS,
    shutdown: resolveShutdown(options.shutdown),
    destinationQueue: Object.freeze({
      maxBytes: options.destinationQueue?.maxBytes ?? DEFAULT_QUEUE_MAX_BYTES
    }),
    errorOwnFields: options.errorOwnFields ?? 'all',
    errorOwnFieldNames: Object.freeze([...(options.errorOwnFieldNames ?? [])]),
    serializers: Object.freeze({ ...(options.serializers ?? {}) }),
    timestamp: options.timestamp ?? ((): string => new Date().toISOString())
  }
  return Object.freeze(merged)
}
