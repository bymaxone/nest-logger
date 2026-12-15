/**
 * The fixed bounds and tables of the ingest.
 *
 * Layer: ingest, constants.
 */

/** The injection token of the resolved options of the ingest module. */
export const BYMAX_LOGGER_INGEST_OPTIONS: unique symbol = Symbol('BYMAX_LOGGER_INGEST_OPTIONS')

/** Bounds that no option changes. */
export const INGEST_LIMITS = Object.freeze({
  releaseLength: 64,
  routeLength: 256,
  errorNameLength: 128,
  errorMessageLength: 1024,
  stackLength: 8192,
  stackLines: 50,
  endpointLength: 256,
  pointerLength: 256,
  typeNameLength: 64,
  userAgentLength: 256,
  vitalValue: 600_000,
  /** How old a report may be, in milliseconds. */
  maxAgeMs: 24 * 60 * 60 * 1000,
  /** How far ahead of the server clock a report may be, in milliseconds. */
  maxAheadMs: 5 * 60 * 1000,
  clientKeys: 10_000,
  fingerprintsPerClient: 32,
  /** How long a client's refused batches are silent after one warning, in milliseconds. */
  refusalQuietMs: 60_000,
  /** How long the process is silent after any such warning, in milliseconds. */
  refusalProcessQuietMs: 1000,
  clientKeySecretBytes: 16
} as const)

/** For each web vital, the highest `good` value and the highest `needs_improvement` value. */
export const WEB_VITAL_THRESHOLDS = Object.freeze({
  LCP: [2500, 4000],
  INP: [200, 500],
  CLS: [0.1, 0.25],
  FCP: [1800, 3000],
  TTFB: [800, 1800]
} as const)
