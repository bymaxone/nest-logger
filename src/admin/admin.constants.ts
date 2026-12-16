/**
 * Injection token and defaults of the `@bymax-one/nest-logger/admin` subpath.
 *
 * Layer: admin. The token is a registered symbol, so two copies of the package resolve the same one.
 */

/** Resolved administration options. */
export const BYMAX_LOGGER_ADMIN_OPTIONS = Symbol.for('@bymax-one/nest-logger:admin-options')

/** The line field the logger writes an event name to, unless its `eventNameField` says otherwise. */
export const DEFAULT_EVENT_NAME_FIELD = 'event.name'

/** Defaults and hard bounds of the read surface. */
export const ADMIN_LIMITS = {
  /** Longest window a single query may span: seven days. */
  maxWindowMs: 7 * 24 * 60 * 60 * 1000,
  /** Entries a page returns unless the caller asks for fewer. */
  defaultLimit: 100,
  /** Entries a page may return, whatever the options say. */
  maxLimit: 1000,
  /** Milliseconds a single request to the store may take. */
  timeoutMs: 10_000,
  /** Bytes read from one response before the read is cut. */
  maxResponseBytes: 8 * 1024 * 1024,
  /** Longest value of a filter, in characters. */
  maxFilterValueLength: 256,
  /** Most values one list filter holds. */
  maxFilterValues: 32,
  /** Longest retention an application may declare: ten years, in hours. */
  maxRetentionHours: 87_600,
  /** Most buckets one count over time returns. */
  maxBuckets: 200,
  /** Shortest bucket of a count over time, in milliseconds. */
  minStepMs: 1000,
  /** Event names a count by event returns when the call names no limit. */
  defaultEventLimit: 20,
  /** Most event names a count by event returns. */
  maxEventLimit: 100,
  /** Longest event name the reader accepts, in characters. */
  maxEventNameLength: 128
} as const
