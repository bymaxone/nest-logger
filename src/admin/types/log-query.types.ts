/**
 * Shapes the log query surface takes and returns. All of them are plain JSON.
 *
 * Layer: admin, types.
 */

/** A point in time: a `Date` or epoch milliseconds. */
export type LogQueryTime = Date | number

/** The window of a read. */
export interface LogWindowParams {
  /** Start of the window, inclusive. */
  from: LogQueryTime
  /** End of the window, exclusive. */
  to: LogQueryTime
  /** Cancels the request. */
  signal?: AbortSignal
}

/** The window and the filters shared by the reads of entries and of counts. */
export interface LogCountParams extends LogWindowParams {
  /** Only entries of these services. */
  services?: readonly string[]
  /** Only lines that contain this text, whatever its case. */
  contains?: string
  /** Only entries of this trace: 32 lowercase hexadecimal characters. */
  traceId?: string
  /** Only entries of this request. */
  requestId?: string
  /** Only entries whose error class has this name. */
  errorType?: string
  /**
   * Only entries of this tenant. The host passes the tenant of its own session, never a value from
   * a request, nor the tenant header the logger records (a client asserts it): the library cannot
   * tell a tenant the caller may see from one it may not. Without it a read spans every tenant.
   */
  tenantId?: string
}

/** What `countByLevelOverTime` is asked: a count's filters and the width of a bucket. */
export interface LogOverTimeParams extends LogCountParams {
  /**
   * Width of one bucket in milliseconds: an integer of at least `minStepMs` that divides the window,
   * so that the buckets tile it exactly and sum to what `countByLevel` returns, except that a stamp
   * inside a millisecond at either end of the window can differ by one (see the README).
   */
  stepMs: number
}

/** What `countByEvent` is asked: a count's filters and how many names to return. */
export interface LogEventParams extends LogCountParams {
  /** Most event names returned. Default 20, at most 100. */
  limit?: number
}

/** What `queryEntries` is asked. */
export interface LogQueryParams extends LogCountParams {
  /** Only entries of these levels. Selects on the stream label, never by reading every line. */
  levels?: readonly string[]
  /** Entries to return, up to the configured bound. */
  limit?: number
  /** The `nextCursor` of the previous page. Opaque: pass it back as it came. */
  cursor?: string
}

/** One log entry. A member the line does not carry is absent. */
export interface LogQueryEntry {
  /** Nanoseconds since the epoch, as text: a number of that size is not safe in a double. */
  timestampNs: string
  /** The same instant in ISO 8601, to the millisecond. */
  time: string
  /** The level: of the stream when it is indexed, otherwise of the line. */
  level: string
  /** The message; the whole line when it is not a JSON object. */
  msg: string
  /** The service that wrote the entry. */
  service: string
  /** The deployment environment. */
  deployment?: string
  context?: string
  trace_id?: string
  span_id?: string
  trace_flags?: string
  requestId?: string
  method?: string
  /** The request target, without query, fragment or user info. */
  url?: string
  statusCode?: number
  /** Milliseconds the request took. */
  duration?: number
  /** The client address with its last group replaced. */
  ip?: string
  userAgent?: string
  /** The class name of the error. */
  errorType?: string
  errorMessage?: string
  /**
   * The event name the logger derived from the `logKey`, read from the configured `eventNameField`.
   * Absent when the line has none, or one outside the grammar; never `null`.
   */
  event?: string
  /** False when the stream has no level label, so a level filter cannot reach the entry. */
  isLevelIndexed: boolean
}

/** One page of entries, newest first. */
export interface LogQueryPage {
  entries: readonly LogQueryEntry[]
  /** Pass it as `cursor` for the next page; `null` when the window has no more. */
  nextCursor: string | null
}

/** Entries per level in a window. */
export interface LogLevelCounts {
  /** Entries of each level a level filter can reach. */
  counts: Readonly<Record<string, number>>
  /** Every entry counted, indexed or not. */
  total: number
  /** Entries whose stream has no level label; not part of `counts`. */
  unindexed: number
  /** False when the store limited the scan, so the numbers are a floor. */
  isComplete: boolean
}

/** One bucket of a count over time: `[start, start + stepMs)`. */
export interface LogLevelBucket {
  /** Epoch milliseconds of the first instant of the bucket. */
  start: number
  /** Entries per level; every level seen in any bucket is present in every bucket, zero included. */
  counts: Readonly<Record<string, number>>
}

/** The entries of a window per level, bucket by bucket. */
export interface LogLevelSeries {
  stepMs: number
  buckets: readonly LogLevelBucket[]
  /** Entries with no level label, summed over every bucket. */
  unindexed: number
  /** False when the store warned that it cut the answer, or answered something unreadable. */
  isComplete: boolean
}

/** One event name and the entries that carry it. */
export interface LogEventCount {
  event: string
  count: number
}

/** The event names of a window, most frequent first. */
export interface LogEventCounts {
  /** At most `limit` names, by count descending and then name. */
  events: readonly LogEventCount[]
  /** Entries whose event name is inside the grammar. */
  total: number
  /** Entries whose name is inside the grammar and not among `events`. */
  others: number
  /** Entries whose name is outside the grammar and so is not counted by name. */
  dropped: number
  /** False when the store warned that it cut the answer, or answered something unreadable. */
  isComplete: boolean
}

/** What a window holds, for the choices of a filter. */
export interface LogFacets {
  services: readonly string[]
  levels: readonly string[]
  /** Error class names. */
  errorTypes: readonly string[]
  /** False when the store limited the scan for error class names. */
  isComplete: boolean
}

/** The bounds and the state of the store, never its address or its authorization. */
export interface LogQueryConfig {
  isStoreConfigured: boolean
  /** True when a cheap read of the store answered now. */
  isStoreReachable: boolean
  /** As the application declared it; `null` when it did not. */
  retentionHours: number | null
  maxWindowMs: number
  maxLimit: number
  timeoutMs: number
  maxResponseBytes: number
  maxFilterValueLength: number
  /** Most buckets one count over time returns. */
  maxBuckets: number
  /** Shortest bucket of a count over time, in milliseconds. */
  minStepMs: number
  /** The line field read as the event name, or `null` when event names are off. */
  eventNameField: string | null
}
