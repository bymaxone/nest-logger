/**
 * The markers the optional modules provide so the base module can tell they are imported.
 *
 * Layer: server. A registry symbol is shared by value across the separately built subpaths, and
 * none of these is exported from any of them.
 */

/** Provided by `BymaxLoggerIngestModule`. */
export const INGEST_CAPABILITY_MARKER: unique symbol = Symbol.for(
  'bymax-one:nest-logger:capability:ingest'
)

/** Provided by `BymaxLoggerAdminModule`. */
export const ADMIN_CAPABILITY_MARKER: unique symbol = Symbol.for(
  'bymax-one:nest-logger:capability:admin'
)

/** Provided by `BymaxLoggerObservabilityModule`. */
export const METRICS_CAPABILITY_MARKER: unique symbol = Symbol.for(
  'bymax-one:nest-logger:capability:metrics'
)

/** Provided by `BymaxLoggerModule.forRoot` next to the exception filter it registers. */
export const EXCEPTIONS_CAPABILITY_MARKER: unique symbol = Symbol.for(
  'bymax-one:nest-logger:capability:exceptions'
)

/**
 * Set on the class `LoggerMetricsContributor`, wherever the application lists it: the contributor
 * finds it by this key among the providers, so metrics read as on whether the observability module
 * or the application's own module provides it.
 */
export const METRICS_CLASS_METADATA: unique symbol = Symbol.for(
  'bymax-one:nest-logger:capability:metrics-class'
)
