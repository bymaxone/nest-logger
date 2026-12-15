/**
 * The closed value sets of the browser report ingest, what a batch may carry and what became of it,
 * and the token of the counts.
 *
 * Layer: shared, constants. The sets are the labels of the ingest counters too, so a value added here
 * adds a series.
 */

/** What became of a batch. */
export const BROWSER_INGEST_OUTCOMES = Object.freeze([
  'accepted',
  'invalid',
  'too_large',
  'unsupported_media_type',
  'origin_refused',
  'rate_limited'
] as const)

/** The kinds of report a browser may send. */
export const CLIENT_REPORT_KINDS = Object.freeze([
  'error',
  'contract_violation',
  'web_vital'
] as const)

/** What became of one report of an accepted batch. */
export const BROWSER_REPORT_OUTCOMES = Object.freeze([
  'accepted',
  'sampled_out',
  'duplicate',
  'overloaded',
  'stale'
] as const)

/** The web vitals that are measured. */
export const WEB_VITAL_NAMES = Object.freeze(['LCP', 'INP', 'CLS', 'FCP', 'TTFB'] as const)

/** How a measured web vital rates against the fixed thresholds. */
export const WEB_VITAL_RATINGS = Object.freeze(['good', 'needs_improvement', 'poor'] as const)

/**
 * DI token of the {@link IBrowserIngestTally}, provided by `BymaxLoggerIngestModule`. Registered
 * with `Symbol.for`, so each built subpath names the same one.
 */
export const LOGGER_BROWSER_INGEST_TALLY_TOKEN: unique symbol = Symbol.for(
  'BYMAX_LOGGER_BROWSER_INGEST_TALLY'
)
