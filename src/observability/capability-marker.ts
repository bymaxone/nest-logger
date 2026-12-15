/**
 * The marker this module provides so the base module can tell it is imported.
 *
 * Layer: observability. The registry symbol has the same key as the one the base module looks up, which a spec
 * pins; it is exported from no subpath.
 */

/** Provided by the observability module. */
export const METRICS_CAPABILITY_MARKER: unique symbol = Symbol.for(
  'bymax-one:nest-logger:capability:metrics'
)

/** Set on `LoggerMetricsContributor`, so the base module finds it wherever it is provided. */
export const METRICS_CLASS_METADATA: unique symbol = Symbol.for(
  'bymax-one:nest-logger:capability:metrics-class'
)
