/**
 * The marker this module provides so the base module can tell it is imported.
 *
 * Layer: ingest. The registry symbol has the same key as the one the base module looks up, which a spec
 * pins; it is exported from no subpath.
 */

/** Provided by the ingest module. */
export const INGEST_CAPABILITY_MARKER: unique symbol = Symbol.for(
  'bymax-one:nest-logger:capability:ingest'
)
